import { useCallback, useEffect, useRef, useState } from 'react';
import { useChartDB } from '@/hooks/use-chartdb';
import { useStorage } from '@/hooks/use-storage';
import type { Diagram } from '@/lib/domain/diagram';
import {
    domainLayoutFingerprint,
    domainSchemaInput,
    domainLayoutSnapshot,
    serializeDomainSchemaInput,
    validateClassification,
} from '@/lib/domain-layout';
import { annotateDomainTables } from '@/lib/incremental-domain-layout';
import {
    automaticLayoutPlan,
    isAutomaticTableDraft,
    preserveAutomaticLayout,
} from '@/lib/automatic-domain-layout';
import { arrangeBusinessMap } from '@/lib/business-map-worker';
import {
    automaticCLISelection,
    readAIConnections,
    canUseSelection,
} from '@/lib/ai-connections';

type Snapshot = Required<Pick<Diagram, 'id'>> & {
    tables: NonNullable<Diagram['tables']>;
    relationships: NonNullable<Diagram['relationships']>;
    areas: NonNullable<Diagram['areas']>;
    notes: NonNullable<Diagram['notes']>;
    targetTableIds: string[];
    explicitRetry?: boolean;
    retryPlan?: { moveTableIds: string[]; initial: boolean };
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
    enabled = true,
}: {
    paused: boolean;
    language: string;
    enabled?: boolean;
}) {
    const chart = useChartDB();
    const { getConfig, getDomainLayoutScope, retryFailedWrites } = useStorage();
    const latest = useRef(chart);
    latest.current = chart;
    const [connectionLabel, setConnectionLabel] = useState('');
    const [snapshot, setSnapshot] = useState<Snapshot>();
    const [status, setStatus] = useState<{
        busy: boolean;
        error: string;
        placed: number;
        reviewNeeded: number;
        deferred?: boolean;
    }>({
        busy: false,
        error: '',
        placed: 0,
        reviewNeeded: 0,
    });
    const loadedId = useRef('');
    const attempted = useRef<Snapshot>();
    const active = useRef<AbortController>();
    const jobTargets = useRef<{
        snapshot: Snapshot;
        ids: string[];
        moveTableIds: string[];
        initial: boolean;
    }>();
    const addTimer = useRef<ReturnType<typeof setTimeout>>();
    const drafts = useRef(new Set<string>());
    const capture = useCallback((diagram: Diagram) => {
        setConnectionLabel('');
        loadedId.current = diagram.id;
        drafts.current = new Set(
            (diagram.tables ?? [])
                .filter(isAutomaticTableDraft)
                .map((t) => t.id)
        );
        jobTargets.current = undefined;
        setSnapshot(snapshotOf(diagram));
        setStatus({ busy: false, error: '', placed: 0, reviewNeeded: 0 });
    }, []);
    chart.events.useSubscription((event) => {
        if (event.action === 'load_diagram') {
            clearTimeout(addTimer.current);
            capture(event.data.diagram);
        } else if (
            (event.action === 'add_tables' && !event.data.restoring) ||
            (event.action === 'update_table' &&
                drafts.current.has(event.data.id)) ||
            (event.action === 'remove_tables' &&
                event.data.tableIds.some((id) => drafts.current.has(id))) ||
            (event.action === 'add_field' &&
                drafts.current.has(event.data.tableId))
        ) {
            if (event.action === 'add_tables')
                for (const table of event.data.tables)
                    if (isAutomaticTableDraft(table))
                        drafts.current.add(table.id);
            const id = latest.current.diagramId;
            clearTimeout(addTimer.current);
            addTimer.current = setTimeout(
                () => {
                    const current = latest.current;
                    if (current.diagramId === id)
                        capture({
                            ...current.currentDiagram,
                            id,
                            tables: current.tables,
                            relationships: current.relationships,
                            areas: current.areas,
                            notes: current.notes,
                        });
                },
                event.action === 'add_tables' ? 300 : 1200
            );
        }
    });
    useEffect(() => () => clearTimeout(addTimer.current), []);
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
            !snapshot.targetTableIds.length ||
            (!enabled && !snapshot.explicitRetry)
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
            if (preferences?.autoArrange === false && !snapshot.explicitRetry)
                return;
            const plan = automaticLayoutPlan(
                snapshot.tables,
                scope,
                snapshot.explicitRetry,
                snapshot.explicitRetry && snapshot.retryPlan
                    ? {
                          targetTableIds: snapshot.targetTableIds,
                          ...snapshot.retryPlan,
                      }
                    : undefined
            );
            if (!plan) return;
            if (plan.mode === 'deferred') {
                setStatus({
                    busy: false,
                    error: '',
                    placed: 0,
                    reviewNeeded: 0,
                    deferred: true,
                });
                return;
            }
            const metadataResponse = await fetch('/api/ai/domain-layout', {
                signal: controller.signal,
            });
            if (!metadataResponse.ok) throw new Error('AI_LAYOUT_CONFIG_ERROR');
            const connections = readAIConnections(
                await metadataResponse.json()
            );
            if (controller.signal.aborted) return;
            const savedModel =
                plan.mode !== 'incremental'
                    ? preferences?.model
                    : preferences?.incrementalModel;
            const savedConnection =
                plan.mode !== 'incremental'
                    ? preferences?.connection
                    : preferences?.incrementalConnection;
            const defaults = config?.aiDefaults;
            const defaultModel =
                plan.mode === 'incremental'
                    ? defaults?.incrementalModel
                    : defaults?.model;
            const defaultConnection =
                plan.mode === 'incremental'
                    ? defaults?.incrementalConnection
                    : defaults?.connection;
            const selection = savedModel
                ? {
                      connection: savedConnection ?? ('openai-api' as const),
                      model: savedModel,
                  }
                : defaultModel && defaultConnection?.endsWith('-cli')
                  ? { connection: defaultConnection, model: defaultModel }
                  : automaticCLISelection(
                        connections,
                        plan.mode === 'incremental'
                    );
            if (!selection) throw new Error('AI_LAYOUT_KEY_REQUIRED');
            if (!canUseSelection(connections, selection))
                throw new Error('AI_LAYOUT_MODEL_UNAVAILABLE');
            const entry = connections.find(
                (c) => c.id === selection.connection
            )!;
            setConnectionLabel(
                `${entry.label} · ${entry.models.find((m) => m.id === selection.model)?.name ?? selection.model}`
            );
            const { targetTableIds } = plan;
            jobTargets.current = {
                snapshot,
                ids: targetTableIds,
                moveTableIds: plan.moveTableIds,
                initial: plan.mode === 'initial',
            };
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
                    preferences?.includeComments !== false
                ),
                ...selection,
                currentLayout: domainLayoutSnapshot(snapshot.tables, 'diagram'),
                ...(plan.mode === 'incremental'
                    ? {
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
                                              domain.id ===
                                              table.businessDomain!.id
                                      )
                              )
                              .map((table) => ({
                                  tableId: table.id,
                                  domainId: table.businessDomain!.id,
                                  // Older layouts used the ownership domain as their
                                  // spatial identity; expose the same fallback to AI.
                                  placementGroup: table.businessDomain!
                                      .placementGroup ?? {
                                      id: table.businessDomain!.id,
                                      name: table.businessDomain!.name,
                                  },
                              })),
                      }
                    : {}),
            });
            attempted.current = snapshot;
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
            let updated;
            if (plan.mode === 'initial') {
                const placed = await arrangeBusinessMap(
                    { ...snapshot, classification, preserveAreas: true },
                    controller.signal
                );
                updated = annotateDomainTables(
                    placed.tables,
                    placed.classification,
                    placed.colors
                );
            } else {
                updated = preserveAutomaticLayout({
                    ...snapshot,
                    classification,
                    plan,
                    catalog: scope.domains,
                });
            }
            if (controller.signal.aborted) return;
            const beforeSave = latest.current;
            if (
                beforeSave.diagramId !== snapshot.id ||
                domainLayoutFingerprint(
                    beforeSave.tables,
                    beforeSave.relationships,
                    beforeSave.areas,
                    beforeSave.notes
                ) !== fingerprint
            )
                throw new Error('AI_LAYOUT_STALE');
            const patches = new Map(
                updated
                    .filter((table) => targets.has(table.id))
                    .map((table) => [table.id, table])
            );
            saving = true;
            await beforeSave.updateTablesState(
                (tables) =>
                    tables.map((table) => patches.get(table.id) ?? table),
                { updateHistory: true }
            );
            if (!controller.signal.aborted)
                setStatus({
                    busy: false,
                    error: '',
                    placed: plan.moveTableIds.length,
                    reviewNeeded: classification.assignments.filter(
                        (item) => item.confidence === 'low'
                    ).length,
                });
        };
        void run().catch((cause) => {
            if (cause instanceof Error && cause.message === 'AI_LAYOUT_STALE')
                jobTargets.current = undefined;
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
        enabled,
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
        const layoutUnchanged =
            domainLayoutFingerprint(
                current.tables,
                current.relationships,
                current.areas,
                current.notes
            ) ===
            domainLayoutFingerprint(
                snapshot.tables,
                snapshot.relationships,
                snapshot.areas,
                snapshot.notes
            );
        // An inference failure may be followed by manual placement. Reuse the
        // old movement scope only while the map itself is still unchanged.
        const originalPlan =
            layoutUnchanged && jobTargets.current?.snapshot === snapshot
                ? jobTargets.current
                : undefined;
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
                        placed:
                            originalPlan?.moveTableIds.length ??
                            alreadyApplied.length,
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
            explicitRetry: true,
            retryPlan: originalPlan
                ? {
                      moveTableIds: originalPlan.moveTableIds,
                      initial: originalPlan.initial,
                  }
                : undefined,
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
    const refresh = useCallback(() => {
        const current = latest.current;
        attempted.current = undefined;
        if (current.diagramId)
            capture({
                ...current.currentDiagram,
                id: current.diagramId,
                tables: current.tables,
                relationships: current.relationships,
                areas: current.areas,
                notes: current.notes,
            });
    }, [capture]);
    const suspend = useCallback(() => {
        attempted.current = snapshot;
        active.current?.abort();
    }, [snapshot]);
    return {
        ...status,
        connectionLabel,
        retry,
        dismiss,
        cancel,
        refresh,
        suspend,
    };
}
