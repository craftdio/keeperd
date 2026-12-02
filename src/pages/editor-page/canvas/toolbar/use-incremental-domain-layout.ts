import { useCallback, useEffect, useRef, useState } from 'react';
import { useChartDB } from '@/hooks/use-chartdb';
import { useStorage } from '@/hooks/use-storage';
import type { Diagram } from '@/lib/domain/diagram';
import {
    domainLayoutFingerprint,
    domainSchemaInput,
    serializeDomainSchemaInput,
    validateClassification,
} from '@/lib/domain-layout';
import { arrangeNewDomainTables } from '@/lib/incremental-domain-layout';
import { isDomainModel } from '@/lib/domain/domain-model';

type Snapshot = Required<Pick<Diagram, 'id'>> & {
    tables: NonNullable<Diagram['tables']>;
    relationships: NonNullable<Diagram['relationships']>;
    areas: NonNullable<Diagram['areas']>;
    notes: NonNullable<Diagram['notes']>;
    targetTableIds: string[];
    explicitRetry?: boolean;
};
const snapshotOf = (diagram: Diagram): Snapshot => ({
    id: diagram.id,
    tables: diagram.tables ?? [],
    relationships: diagram.relationships ?? [],
    areas: diagram.areas ?? [],
    notes: diagram.notes ?? [],
    targetTableIds: (diagram.tables ?? [])
        .filter((table) => !table.businessDomain)
        .map((table) => table.id),
});
const sameCollection = (left: unknown[], right: unknown[]) =>
    left === right || (!left.length && !right.length);

export function useIncrementalDomainLayout({
    paused,
    language,
}: {
    paused: boolean;
    language: string;
}) {
    const chart = useChartDB();
    const { getConfig, getDomainLayoutScope, retryFailedWrites } = useStorage();
    const latest = useRef(chart);
    latest.current = chart;
    const [snapshot, setSnapshot] = useState<Snapshot>();
    const [status, setStatus] = useState({
        busy: false,
        error: '',
        placed: 0,
        reviewNeeded: 0,
    });
    const loadedId = useRef('');
    const attempted = useRef<Snapshot>();
    const active = useRef<AbortController>();
    const jobTargets = useRef<{ snapshot: Snapshot; ids: string[] }>();
    const capture = useCallback((diagram: Diagram) => {
        loadedId.current = diagram.id;
        jobTargets.current = undefined;
        setSnapshot(snapshotOf(diagram));
        setStatus({ busy: false, error: '', placed: 0, reviewNeeded: 0 });
    }, []);
    chart.events.useSubscription((event) => {
        if (event.action === 'load_diagram') capture(event.data.diagram);
    });
    useEffect(() => {
        if (chart.diagramId && loadedId.current !== chart.diagramId)
            capture({
                ...chart.currentDiagram,
                id: chart.diagramId,
                tables: chart.tables,
                relationships: chart.relationships,
                areas: chart.areas,
                notes: chart.notes,
            });
    }, [chart, capture]);

    useEffect(() => {
        if (
            import.meta.env.VITE_LOCAL_ERD !== 'true' ||
            !snapshot ||
            paused ||
            chart.readonly ||
            attempted.current === snapshot ||
            !snapshot.targetTableIds.length
        )
            return;
        const controller = new AbortController();
        active.current = controller;
        let saving = false;
        const run = async () => {
            // Refresh repository scope before reading cached config, so a
            // migration/full-snapshot cache cannot hide domains or stale consent.
            const scope = await getDomainLayoutScope(snapshot.id);
            const config = await getConfig();
            const preferences = config?.domainLayouts?.[scope.key];
            if (controller.signal.aborted) return;
            attempted.current = snapshot;
            // An imported diagram cannot opt itself into paid requests. Only a
            // saved workspace preference for this managed repository can do so.
            if (
                !scope.managed ||
                !preferences ||
                (preferences?.autoArrange !== true &&
                    !snapshot.explicitRetry) ||
                (!scope.domains.length && !snapshot.explicitRetry) ||
                !isDomainModel(preferences?.incrementalModel) ||
                controller.signal.aborted
            )
                return;
            const pending = new Set(scope.pendingTableIds ?? []);
            const targetTableIds = snapshot.targetTableIds.filter(
                (id) => snapshot.explicitRetry || pending.has(id)
            );
            if (!targetTableIds.length) return;
            jobTargets.current = { snapshot, ids: targetTableIds };
            const targets = new Set(targetTableIds);
            const live = latest.current;
            if (
                live.diagramId !== snapshot.id ||
                !sameCollection(live.tables, snapshot.tables) ||
                !sameCollection(live.relationships, snapshot.relationships) ||
                !sameCollection(live.areas, snapshot.areas) ||
                !sameCollection(live.notes, snapshot.notes)
            )
                throw new Error('AI_LAYOUT_STALE');
            const fingerprint = domainLayoutFingerprint(
                snapshot.tables,
                snapshot.relationships,
                snapshot.areas,
                snapshot.notes
            );
            setStatus({ busy: true, error: '', placed: 0, reviewNeeded: 0 });
            const body = serializeDomainSchemaInput({
                ...domainSchemaInput(
                    snapshot.tables,
                    snapshot.relationships,
                    snapshot.areas,
                    '',
                    language,
                    preferences.includeComments !== false
                ),
                model: preferences.incrementalModel,
                ...(preferences.incrementalConnection
                    ? { connection: preferences.incrementalConnection }
                    : {}),
                mode: 'incremental',
                targetTableIds,
                knownDomains: scope.domains,
                existingAssignments: snapshot.tables
                    .filter(
                        (table) =>
                            !targets.has(table.id) &&
                            table.businessDomain &&
                            scope.domains.some(
                                (domain) =>
                                    domain.id === table.businessDomain!.id
                            )
                    )
                    .map((table) => ({
                        tableId: table.id,
                        domainId: table.businessDomain!.id,
                    })),
            });
            const res = await fetch('/api/ai/domain-layout', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Local-ERD': 'ai-layout',
                },
                signal: controller.signal,
                body,
            });
            const value = await res.json();
            if (!res.ok)
                throw new Error(
                    typeof value.code === 'string' &&
                        /^AI_LAYOUT_[A-Z_]+$/.test(value.code)
                        ? value.code
                        : 'AI_LAYOUT_FAILED'
                );
            const classification = validateClassification(
                value,
                snapshot.tables.filter((table) => targets.has(table.id))
            );
            if (controller.signal.aborted) return;
            const current = latest.current;
            if (
                current.diagramId !== snapshot.id ||
                domainLayoutFingerprint(
                    current.tables,
                    current.relationships,
                    current.areas,
                    current.notes
                ) !== fingerprint
            )
                throw new Error('AI_LAYOUT_STALE');
            const updated = arrangeNewDomainTables({
                ...snapshot,
                targetTableIds,
                classification,
                catalog: scope.domains,
            });
            const patches = new Map(
                updated
                    .filter((table) => targets.has(table.id))
                    .map((table) => [table.id, table])
            );
            saving = true;
            await current.updateTablesState(
                (tables) =>
                    tables.map((table) => patches.get(table.id) ?? table),
                { updateHistory: true }
            );
            if (!controller.signal.aborted)
                setStatus({
                    busy: false,
                    error: '',
                    placed: targets.size,
                    reviewNeeded: classification.assignments.filter(
                        (item) => item.confidence === 'low'
                    ).length,
                });
        };
        void run().catch((cause) => {
            if (!controller.signal.aborted)
                setStatus({
                    busy: false,
                    error:
                        cause instanceof Error &&
                        cause.message.startsWith('AI_LAYOUT_')
                            ? cause.message
                            : saving
                              ? 'AI_LAYOUT_SAVE_FAILED'
                              : 'AI_LAYOUT_FAILED',
                    placed: 0,
                    reviewNeeded: 0,
                });
        });
        return () => controller.abort();
    }, [
        snapshot,
        paused,
        chart.readonly,
        getConfig,
        getDomainLayoutScope,
        language,
    ]);

    const retry = useCallback(async () => {
        if (!snapshot || latest.current.diagramId !== snapshot.id) return;
        const controller = new AbortController();
        active.current = controller;
        if (retryFailedWrites) {
            setStatus({ busy: true, error: '', placed: 0, reviewNeeded: 0 });
            try {
                // Undo may have removed the in-memory assignment after a save
                // failure. Recover writes before deciding whether to classify.
                await retryFailedWrites();
            } catch {
                if (
                    !controller.signal.aborted &&
                    latest.current.diagramId === snapshot.id
                )
                    setStatus({
                        busy: false,
                        error: 'AI_LAYOUT_SAVE_FAILED',
                        placed: 0,
                        reviewNeeded: 0,
                    });
                return;
            }
        }
        const current = latest.current;
        if (controller.signal.aborted || current.diagramId !== snapshot.id)
            return;
        const validated =
            jobTargets.current?.snapshot === snapshot
                ? jobTargets.current.ids
                : undefined;
        const remaining = new Set(validated ?? snapshot.targetTableIds);
        const alreadyApplied = current.tables.filter((table) =>
            remaining.has(table.id)
        );
        if (
            alreadyApplied.length &&
            alreadyApplied.every((table) => table.businessDomain)
        ) {
            setStatus({ busy: true, error: '', placed: 0, reviewNeeded: 0 });
            try {
                // A failed save already has an Undo entry. Retry persistence,
                // not classification, so no second paid request is needed.
                if (!retryFailedWrites)
                    await current.updateTablesState(
                        (tables) =>
                            tables.map((table) =>
                                remaining.has(table.id) ? { ...table } : table
                            ),
                        { updateHistory: false }
                    );
                if (latest.current.diagramId === snapshot.id)
                    setStatus({
                        busy: false,
                        error: '',
                        placed: alreadyApplied.length,
                        reviewNeeded: alreadyApplied.filter(
                            (table) =>
                                table.businessDomain?.confidence === 'low'
                        ).length,
                    });
            } catch {
                if (latest.current.diagramId === snapshot.id)
                    setStatus({
                        busy: false,
                        error: 'AI_LAYOUT_SAVE_FAILED',
                        placed: 0,
                        reviewNeeded: 0,
                    });
            }
            return;
        }
        setStatus({ busy: false, error: '', placed: 0, reviewNeeded: 0 });
        setSnapshot({
            ...snapshotOf({
                ...current.currentDiagram,
                id: current.diagramId,
                tables: current.tables,
                relationships: current.relationships,
                areas: current.areas,
                notes: current.notes,
            }),
            targetTableIds: current.tables
                .filter(
                    (table) => remaining.has(table.id) && !table.businessDomain
                )
                .map((table) => table.id),
            explicitRetry: !!validated,
        });
    }, [snapshot, retryFailedWrites]);
    const dismiss = useCallback(
        () => setStatus({ busy: false, error: '', placed: 0, reviewNeeded: 0 }),
        []
    );
    const cancel = useCallback(() => {
        active.current?.abort();
        setStatus({
            busy: false,
            error: 'AI_LAYOUT_CANCELLED',
            placed: 0,
            reviewNeeded: 0,
        });
    }, []);
    return { ...status, retry, dismiss, cancel };
}
