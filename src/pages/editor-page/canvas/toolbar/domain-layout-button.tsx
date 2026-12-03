import { readDomainExecution, appendExecution } from '@/lib/ai-execution';
import type { AIExecutionEvent, AIExecutionRun } from '@/lib/ai-execution';
import { AIExecutionDetails } from './ai-execution-details';
import { usePreparedDomainLayout } from './use-prepared-domain-layout';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Group, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useReactFlow } from '@xyflow/react';
import { useChartDB } from '@/hooks/use-chartdb';
import { useStorage } from '@/hooks/use-storage';
import { Button } from '@/components/button/button';
import { Checkbox } from '@/components/checkbox/checkbox';
import { Textarea } from '@/components/textarea/textarea';
import { Input } from '@/components/input/input';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/dialog/dialog';
import { ToolbarButton } from './toolbar-button';
import {
    domainLayoutFingerprint,
    domainLayoutSnapshot,
    domainSchemaInput,
    serializeDomainSchemaInput,
    taxonomyColor,
    validateClassification,
} from '@/lib/domain-layout';
import type { DomainClassification, DomainCluster } from '@/lib/domain-layout';
import {
    defaultDomainModel,
    defaultIncrementalModel,
    isDomainModel,
} from '@/lib/domain/domain-model';
import type { DomainModel } from '@/lib/domain/domain-model';
import {
    readAIConnections,
    canUseSelection,
    initialSelection,
    automaticCLISelection,
    lightSelection,
} from '@/lib/ai-connections';
import type { AIConnection, AIConnectionId } from '@/lib/ai-connections';
import { AIModelSelect, AIConnectionsPanel } from './ai-connection-settings';
import { annotateDomainTables } from '@/lib/incremental-domain-layout';
import { businessDomainCatalog } from '@/lib/domain/business-domain';
import { DomainLayoutPreview } from './domain-layout-preview';
import { useIncrementalDomainLayout } from './use-incremental-domain-layout';

export const DomainLayoutButton: React.FC = () => {
    const { t, i18n } = useTranslation();
    const {
        tables,
        relationships,
        areas,
        notes,
        diagramId,
        readonly,
        updateTablesState,
    } = useChartDB();
    const { fitView } = useReactFlow();
    const { getConfig, getDomainLayoutScope, updateConfig, retryFailedWrites } =
        useStorage();
    const [open, setOpen] = useState(false);
    const settingsPanel = useRef<HTMLDivElement>(null);
    const [config, setConfig] = useState<{
        configured: boolean;
        model: string;
        connections: AIConnection[];
    }>();
    const [refresh, setRefresh] = useState(0);
    const [connection, setConnection] = useState<AIConnectionId>('openai-api');
    const [incrementalConnection, setIncrementalConnection] =
        useState<AIConnectionId>('openai-api');
    const hasSavedSelection = useRef(false);
    const initializedSelection = useRef(false);
    const [guidance, setGuidance] = useState('');
    const [model, setModel] = useState<DomainModel>(defaultDomainModel);
    const [incrementalModel, setIncrementalModel] = useState<DomainModel>(
        defaultIncrementalModel
    );
    const [autoArrange, setAutoArrange] = useState(true);
    const [preferencesSaved, setPreferencesSaved] = useState(false);
    const [preferencesReady, setPreferencesReady] = useState(true);
    const [preserveAreas, setPreserveAreas] = useState(true);
    const [includeComments, setIncludeComments] = useState(true);
    const [search, setSearch] = useState('');
    const [instruction, setInstruction] = useState('');
    const [runs, setRuns] = useState<AIExecutionRun[]>([]);
    const session = useRef(crypto.randomUUID());
    const previousDiagram = useRef(diagramId);
    const adjustments = useRef<string[]>([]);
    const runNumber = useRef(0);
    const pendingPlacement = useRef<{
        result: DomainClassification;
        instructions: string[];
        runId: string;
        rollback?: typeof preview;
        instruction: string;
        keepInstruction?: boolean;
    }>();
    useEffect(() => {
        if (!open || previousDiagram.current !== diagramId) {
            request.current?.abort();
            session.current = crypto.randomUUID();
            adjustments.current = [];
            runNumber.current = 0;
            pendingPlacement.current = undefined;
            setRuns([]);
            setInstruction('');
            setGuidance('');
        }
        previousDiagram.current = diagramId;
    }, [open, diagramId]);
    const [busy, setBusy] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const failedSave = useRef<'layout' | 'preferences' | 'automatic'>();
    const [preview, setPreview] = useState<{
        result: DomainClassification;
        fingerprint: string;
        diagramId: string;
        base?: {
            tables: typeof tables;
            classification: DomainClassification;
            clusters: DomainCluster[];
            preserveAreas: boolean;
        };
    }>();
    const request = useRef<AbortController>();
    const fingerprint = useMemo(
        () =>
            open
                ? domainLayoutFingerprint(tables, relationships, areas, notes)
                : '',
        [open, tables, relationships, areas, notes]
    );
    const latest = useRef({ fingerprint, diagramId });
    latest.current = { fingerprint, diagramId };
    const stale =
        !!preview &&
        (preview.fingerprint !== fingerprint ||
            preview.diagramId !== diagramId);
    const layoutInput = useMemo(() => {
        if (!open || !preview || stale) return;
        // Manual corrections can leave an empty domain in the preview list.
        const used = new Set(
            preview.result.assignments.map((item) => item.domainId)
        );
        const classification = {
            ...preview.result,
            domains: preview.result.domains.filter((domain) =>
                used.has(domain.id)
            ),
        };
        const base =
            preview.base?.preserveAreas === preserveAreas
                ? preview.base
                : undefined;
        return {
            classification,
            // A changed preservation setting must re-read the saved Area
            // membership, which an unpinned preview has already cleared.
            tables: base?.tables ?? tables,
            relationships,
            areas,
            notes,
            preserveAreas,
            previousLayout: base
                ? {
                      classification: base.classification,
                      clusters: base.clusters,
                  }
                : undefined,
        };
    }, [
        open,
        preview,
        stale,
        tables,
        relationships,
        areas,
        notes,
        preserveAreas,
    ]);
    const {
        prepared: preparedLayout,
        placing,
        error: placementError,
        progress: layoutProgress,
    } = usePreparedDomainLayout(layoutInput);
    useEffect(() => {
        if (!open || (!preparedLayout && !placementError)) return;
        const pending = pendingPlacement.current;
        if (pending && preview?.result === pending.result) {
            pendingPlacement.current = undefined;
            if (placementError) {
                if (pending.rollback) setPreview(pending.rollback);
                setInstruction(pending.instruction);
                setError(placementError);
            } else {
                adjustments.current = pending.instructions;
                if (!pending.keepInstruction) setInstruction('');
                settingsPanel.current?.scrollTo?.({ top: 0 });
            }
            setRuns((current) =>
                current.map((run) =>
                    run.id === pending.runId
                        ? {
                              ...run,
                              endedAt: Date.now(),
                              outcome: placementError ? 'error' : 'ready',
                          }
                        : run
                )
            );
        }
    }, [open, preparedLayout, placementError, preview]);
    useEffect(() => {
        if (!stale || !pendingPlacement.current) return;
        const pending = pendingPlacement.current;
        pendingPlacement.current = undefined;
        setRuns((current) =>
            current.map((run) =>
                run.id === pending.runId
                    ? { ...run, outcome: 'cancelled', endedAt: Date.now() }
                    : run
            )
        );
    }, [stale]);
    const colors = useMemo(
        () => preparedLayout?.colors ?? new Map<string, string>(),
        [preparedLayout]
    );
    const storedDomains = useMemo(
        () =>
            open
                ? businessDomainCatalog(
                      tables.map((table) => table.businessDomain)
                  )
                : [],
        [open, tables]
    );
    const byId = useMemo(
        () => new Map(tables.map((table) => [table.id, table])),
        [tables]
    );
    const automatic = useIncrementalDomainLayout({
        paused: open || busy || saving,
        enabled: autoArrange,
        language: i18n.resolvedLanguage ?? i18n.language ?? 'en',
    });
    useEffect(
        () => setPreferencesSaved(false),
        [
            model,
            connection,
            incrementalModel,
            incrementalConnection,
            autoArrange,
            includeComments,
        ]
    );

    useEffect(() => {
        if (!diagramId) return;
        setPreferencesReady(false);
        hasSavedSelection.current = false;
        initializedSelection.current = false;
        setConnection('openai-api');
        setIncrementalConnection('openai-api');
        setModel(defaultDomainModel);
        setIncrementalModel(defaultIncrementalModel);
        setAutoArrange(true);
        setIncludeComments(true);
        let alive = true;
        void getDomainLayoutScope(diagramId)
            .then(async (scope) => {
                const saved = await getConfig();
                const repositoryPreferences = saved?.domainLayouts?.[scope.key];
                const preferences =
                    repositoryPreferences || saved?.aiDefaults
                        ? { ...saved?.aiDefaults, ...repositoryPreferences }
                        : undefined;
                if (!alive || !preferences) return;
                hasSavedSelection.current = isDomainModel(preferences.model);
                setConnection(preferences.connection ?? 'openai-api');
                setIncrementalConnection(
                    preferences.incrementalConnection ?? 'openai-api'
                );
                if (isDomainModel(preferences.model))
                    setModel(preferences.model);
                if (isDomainModel(preferences.incrementalModel))
                    setIncrementalModel(preferences.incrementalModel);
                setAutoArrange(repositoryPreferences?.autoArrange !== false);
                setIncludeComments(
                    repositoryPreferences?.includeComments !== false
                );
            })
            .catch(() => {
                if (alive) setError('AI_LAYOUT_CONFIG_ERROR');
            })
            .finally(() => {
                if (alive) setPreferencesReady(true);
            });
        return () => {
            alive = false;
        };
    }, [diagramId, getConfig, getDomainLayoutScope]);

    useEffect(() => {
        if (!open) return;
        const controller = new AbortController();
        setConfig(undefined);
        setError('');
        void fetch(`/api/ai/domain-layout${refresh ? '?refresh=1' : ''}`, {
            signal: controller.signal,
        })
            .then(async (res) => {
                if (!res.ok) throw new Error();
                const value = await res.json();
                if (
                    typeof value.configured !== 'boolean' ||
                    typeof value.model !== 'string'
                )
                    throw new Error();
                if (!controller.signal.aborted) {
                    setConfig({
                        configured: value.configured,
                        model: value.model,
                        connections: readAIConnections(value),
                    });
                }
            })
            .catch(() => {
                if (!controller.signal.aborted)
                    setError('AI_LAYOUT_CONFIG_ERROR');
            });
        return () => {
            controller.abort();
            request.current?.abort();
        };
    }, [open, refresh]);
    useEffect(() => {
        if (!config || !preferencesReady || initializedSelection.current)
            return;
        initializedSelection.current = true;
        if (hasSavedSelection.current) return;
        const suggested =
            automaticCLISelection(config.connections, false) ??
            initialSelection(config.connections);
        if (!suggested) return;
        setConnection(suggested.connection);
        setModel(suggested.model);
        const incremental =
            lightSelection(config.connections, suggested.connection) ??
            suggested;
        setIncrementalConnection(incremental.connection);
        setIncrementalModel(incremental.model);
    }, [config, preferencesReady]);
    const connections = config?.connections ?? [];
    const primarySelection = { connection, model };
    const selectedAvailable = canUseSelection(connections, primarySelection);
    const saveKey = async (selected: AIConnectionId, key: string) => {
        const response = await fetch('/api/ai/domain-layout', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Local-ERD': 'ai-layout',
            },
            body: JSON.stringify({
                operation: 'save-key',
                connection: selected,
                key,
            }),
        });
        if (!response.ok) throw new Error('AI_LAYOUT_CONFIG_ERROR');
        setRefresh((value) => value + 1);
    };

    const changeOpen = (value: boolean) => {
        if (saving) return;
        if (!value) {
            request.current?.abort();
            request.current = undefined;
            setBusy(false);
            setPreview(undefined);
        }
        setOpen(value);
    };
    const generate = async (refine = false) => {
        if (
            readonly ||
            busy ||
            placing ||
            !preferencesReady ||
            !selectedAvailable ||
            !tables.length
        )
            return;
        if (
            refine &&
            (!preview || !preparedLayout || stale || !instruction.trim())
        )
            return;
        // A cancelled manual preview must not be immediately replaced by a
        // background auto-apply of this same snapshot when the window closes.
        automatic.suspend();
        const previous = refine ? layoutInput?.classification : undefined;
        const base =
            refine && preparedLayout
                ? {
                      tables: annotateDomainTables(
                          preparedLayout.tables,
                          preparedLayout.classification,
                          preparedLayout.colors
                      ),
                      classification: preparedLayout.classification,
                      clusters: preparedLayout.clusters,
                      preserveAreas,
                  }
                : undefined;
        const instructions = refine
            ? [...adjustments.current, instruction.trim()]
            : [];
        if (!refine) adjustments.current = [];
        const rollback = refine ? preview : undefined;
        const sentInstruction = refine ? instruction.trim() : '';
        const number = ++runNumber.current;
        const runId = crypto.randomUUID();
        setRuns((current) => [
            ...current.map((run, index) =>
                index < current.length - 3
                    ? {
                          ...run,
                          events: run.events.filter(
                              (event) =>
                                  event.kind !== 'request' &&
                                  event.kind !== 'output'
                          ),
                      }
                    : run
            ),
            {
                id: runId,
                number,
                startedAt: Date.now(),
                instruction:
                    (refine ? instruction : guidance).trim() || undefined,
                events: [],
            },
        ]);
        const controller = new AbortController();
        request.current = controller;
        const start = { fingerprint, diagramId };
        setBusy(true);
        requestAnimationFrame(() => {
            if (request.current === controller)
                settingsPanel.current?.scrollTo?.({ top: 0 });
        });
        setError('');
        if (!refine) setPreview(undefined);
        let queued: AIExecutionEvent[] = [];
        let logTimer: ReturnType<typeof setTimeout> | undefined;
        const flush = () => {
            clearTimeout(logTimer);
            logTimer = undefined;
            const events = queued;
            queued = [];
            if (controller.signal.aborted || !events.length) return;
            setRuns((current) =>
                current.map((run) =>
                    run.id === runId
                        ? {
                              ...run,
                              events: events.reduce(
                                  appendExecution,
                                  run.events
                              ),
                          }
                        : run
                )
            );
        };
        try {
            const res = await fetch('/api/ai/domain-layout', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Local-ERD': 'ai-layout',
                    Accept: 'text/event-stream',
                },
                signal: controller.signal,
                body: serializeDomainSchemaInput({
                    ...domainSchemaInput(
                        tables,
                        relationships,
                        areas,
                        guidance,
                        i18n.resolvedLanguage ?? i18n.language ?? 'en',
                        includeComments
                    ),
                    model,
                    connection,
                    currentLayout: domainLayoutSnapshot(
                        base?.tables ?? tables,
                        refine ? 'preview' : 'diagram'
                    ),
                    ...(previous
                        ? {
                              refinement: {
                                  sessionId: session.current,
                                  instructions,
                                  previousResult: previous,
                              },
                          }
                        : {}),
                }),
            });
            const value = await readDomainExecution(res, (event) => {
                if (controller.signal.aborted || request.current !== controller)
                    return;
                queued.push(event);
                if (logTimer === undefined) logTimer = setTimeout(flush, 80);
            });
            flush();
            const result = validateClassification(value, tables);
            if (controller.signal.aborted || request.current !== controller)
                return;
            if (
                start.fingerprint !== latest.current.fingerprint ||
                start.diagramId !== latest.current.diagramId
            ) {
                setRuns((current) =>
                    current.map((run) =>
                        run.id === runId
                            ? {
                                  ...run,
                                  outcome: 'cancelled',
                                  endedAt: Date.now(),
                              }
                            : run
                    )
                );
                setError('AI_LAYOUT_STALE');
                return;
            }
            pendingPlacement.current = {
                result,
                instructions,
                runId,
                rollback,
                instruction: sentInstruction,
            };
            setPreview({ result, ...start, base });
        } catch (cause) {
            setRuns((current) =>
                current.map((run) =>
                    run.id === runId
                        ? {
                              ...run,
                              outcome: controller.signal.aborted
                                  ? 'cancelled'
                                  : 'error',
                              endedAt: Date.now(),
                          }
                        : run
                )
            );
            if (
                !controller.signal.aborted &&
                cause instanceof Error &&
                [
                    'AI_LAYOUT_ACCESS_DENIED',
                    'AI_LAYOUT_ACCOUNT_RESTRICTED',
                ].includes(cause.message)
            ) {
                // Read the server's updated catalog without re-probing the CLI
                // or changing the user's saved selection to another provider.
                try {
                    const metadata = await fetch('/api/ai/domain-layout', {
                        signal: controller.signal,
                    });
                    if (metadata.ok) {
                        const value = await metadata.json();
                        if (
                            !controller.signal.aborted &&
                            request.current === controller
                        )
                            setConfig({
                                configured: value.configured,
                                model: value.model,
                                connections: readAIConnections(value),
                            });
                    }
                } catch {
                    // Keep the original actionable error if metadata is offline.
                }
            }
            if (!controller.signal.aborted)
                setError(
                    cause instanceof Error &&
                        cause.message.startsWith('AI_LAYOUT_')
                        ? cause.message
                        : 'AI_LAYOUT_FAILED'
                );
        } finally {
            flush();
            if (request.current === controller) {
                setBusy(false);
                request.current = undefined;
            }
        }
    };
    const edit = (
        tableId: string,
        change: Partial<DomainClassification['assignments'][number]>
    ) => {
        setPreview((current) => {
            if (!current) return current;
            const target = current.result.assignments.find(
                (item) => item.tableId === tableId
            );
            // Explicit spatial groups are independent of an ownership/color edit.
            // Legacy results still use domainId for both, so moving them requires
            // detaching anchors that would otherwise cross their spatial group.
            const movesPlacement =
                change.domainId !== undefined &&
                target?.placementGroupId === undefined;
            return {
                ...current,
                result: {
                    ...current.result,
                    assignments: current.result.assignments.map((item) => {
                        if (item.tableId === tableId) {
                            const updated = { ...item, ...change };
                            if (movesPlacement) updated.anchorTableId = null;
                            if (
                                change.role === 'taxonomy' ||
                                (change.role !== undefined &&
                                    item.role === 'taxonomy')
                            ) {
                                updated.anchorTableId = null;
                                updated.layoutRole =
                                    change.role === 'taxonomy'
                                        ? 'reference'
                                        : undefined;
                            }
                            return updated;
                        }
                        return movesPlacement && item.anchorTableId === tableId
                            ? { ...item, anchorTableId: null }
                            : item;
                    }),
                },
            };
        });
    };
    const persistPreferences = async () => {
        const scope = await getDomainLayoutScope(diagramId);
        const saved = await getConfig();
        await updateConfig({
            aiDefaults: {
                model,
                connection,
                incrementalModel,
                incrementalConnection,
            },
            domainLayouts: {
                ...saved?.domainLayouts,
                [scope.key]: {
                    model,
                    incrementalModel,
                    connection,
                    incrementalConnection,
                    autoArrange,
                    includeComments,
                },
            },
        });
    };
    const savePreferences = async () => {
        failedSave.current = 'preferences';
        setSaving(true);
        setError('');
        try {
            await persistPreferences();
            setPreferencesSaved(true);
        } catch {
            setError('AI_LAYOUT_SAVE_FAILED');
        } finally {
            setSaving(false);
        }
    };
    const saveAutomaticPreference = async (enabled: boolean) => {
        failedSave.current = 'automatic';
        setAutoArrange(enabled);
        setSaving(true);
        setError('');
        try {
            const scope = await getDomainLayoutScope(diagramId);
            const saved = await getConfig();
            await updateConfig({
                domainLayouts: {
                    ...saved?.domainLayouts,
                    [scope.key]: {
                        ...saved?.domainLayouts?.[scope.key],
                        autoArrange: enabled,
                    },
                },
            });
            if (enabled) automatic.refresh();
            return true;
        } catch {
            setError('AI_LAYOUT_SAVE_FAILED');
            return false;
        } finally {
            setSaving(false);
        }
    };
    const apply = async () => {
        if (!preview || !preparedLayout || stale || readonly || saving || busy)
            return;
        failedSave.current = 'layout';
        setSaving(true);
        setError('');
        try {
            const annotated = annotateDomainTables(
                preparedLayout.tables,
                preparedLayout.classification,
                preparedLayout.colors
            );
            const patches = new Map(
                annotated.map(
                    ({ id, x, y, color, parentAreaId, businessDomain }) => [
                        id,
                        { x, y, color, parentAreaId, businessDomain },
                    ]
                )
            );
            await updateTablesState(
                (current) =>
                    current.map((table) => ({
                        ...table,
                        ...patches.get(table.id),
                    })),
                { updateHistory: true }
            );
            await persistPreferences();
            automatic.dismiss();
            setOpen(false);
            setPreview(undefined);
            // Allow the canvas to consume the new positions before fitting.
            requestAnimationFrame(() => {
                void fitView({ duration: 400, padding: 0.12 });
            });
        } catch {
            setError('AI_LAYOUT_SAVE_FAILED');
        } finally {
            setSaving(false);
        }
    };

    const retrySaving = async () => {
        if (!retryFailedWrites || saving || readonly) return;
        const startId = diagramId;
        setSaving(true);
        try {
            await retryFailedWrites();
            if (latest.current.diagramId !== startId) return;
            // Apply may have failed before preferences were submitted.
            if (failedSave.current === 'automatic') {
                if (!(await saveAutomaticPreference(autoArrange))) return;
            } else await persistPreferences();
            setError('');
            if (failedSave.current === 'layout') {
                automatic.dismiss();
                setOpen(false);
                setPreview(undefined);
            } else setPreferencesSaved(true);
        } catch {
            setError('AI_LAYOUT_SAVE_FAILED');
        } finally {
            setSaving(false);
        }
    };

    const retryPlacement =
        !!preview && !stale && !!placementError && !preparedLayout;
    const restart = !!preview && stale;
    const recoverPlacement = () => {
        const run = runs.at(-1);
        if (!retryPlacement || !preview || busy || saving || placing || !run)
            return;
        setError('');
        pendingPlacement.current = {
            result: preview.result,
            instructions: adjustments.current,
            runId: run.id,
            instruction: instruction.trim(),
            keepInstruction: true,
        };
        setRuns((current) =>
            current.map((item) =>
                item.id === run.id
                    ? { ...item, outcome: undefined, endedAt: undefined }
                    : item
            )
        );
        // Re-run only the local worker; retain the valid AI classification.
        setPreview({ ...preview });
    };

    if (readonly) return null;
    return (
        <>
            <ToolbarButton
                className="w-auto gap-1.5 whitespace-nowrap px-2.5 text-xs font-medium [&_svg]:size-4"
                aria-label={t('ai_domain_layout.title')}
                title={t(
                    automatic.busy
                        ? 'ai_domain_layout.incremental_running'
                        : 'ai_domain_layout.title'
                )}
                onClick={() => {
                    if (automatic.busy) automatic.cancel();
                    setOpen(true);
                }}
                disabled={!tables.length}
            >
                {automatic.busy ? (
                    <Loader2 className="animate-spin" />
                ) : (
                    <Group />
                )}
                <span>{t('ai_domain_layout.title')}</span>
            </ToolbarButton>
            {automatic.busy && automatic.connectionLabel && (
                <span
                    role="status"
                    className="max-w-48 truncate px-1 text-xs text-muted-foreground"
                    title={automatic.connectionLabel}
                >
                    {automatic.connectionLabel}
                </span>
            )}
            {automatic.deferred && (
                <span
                    role="status"
                    className="max-w-64 px-1 text-xs text-muted-foreground"
                >
                    {t('ai_domain_layout.draft_pending')}
                </span>
            )}
            {automatic.placed > 0 && (
                <span role="status" className="px-2 text-xs">
                    {t('ai_domain_layout.incremental_applied', {
                        count: automatic.placed,
                    })}
                </span>
            )}
            {automatic.error && (
                <button
                    type="button"
                    className="px-2 text-xs text-destructive"
                    onClick={() => setOpen(true)}
                >
                    {t('ai_domain_layout.incremental_failed')}
                </button>
            )}
            <Dialog open={open} onOpenChange={changeOpen}>
                <DialogContent className="flex h-[92dvh] w-[calc(100vw-32px)] max-w-[1480px] flex-col gap-3 overflow-hidden p-4 dark:[color-scheme:dark] sm:p-5">
                    <DialogHeader>
                        <DialogTitle>{t('ai_domain_layout.title')}</DialogTitle>
                        <DialogDescription>
                            {t('ai_domain_layout.description', {
                                count: tables.length,
                            })}
                        </DialogDescription>
                    </DialogHeader>
                    <div
                        className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-auto md:grid-cols-[minmax(280px,340px)_minmax(0,1fr)] md:overflow-hidden"
                        data-testid="layout-studio"
                    >
                        <div
                            className="min-h-0 space-y-4 overflow-y-auto pr-1"
                            ref={settingsPanel}
                            role="region"
                            aria-label={t('ai_domain_layout.studio.settings')}
                        >
                            {automatic.error && (
                                <div
                                    role="alert"
                                    className="space-y-2 text-sm text-destructive"
                                >
                                    <p>
                                        {t(
                                            `ai_domain_layout.errors.${automatic.error}`,
                                            {
                                                defaultValue: t(
                                                    'ai_domain_layout.errors.AI_LAYOUT_FAILED'
                                                ),
                                            }
                                        )}
                                    </p>
                                    <Button
                                        variant="outline"
                                        onClick={() => {
                                            automatic.retry();
                                            setOpen(false);
                                        }}
                                    >
                                        {t(
                                            'ai_domain_layout.incremental_retry'
                                        )}
                                    </Button>
                                </div>
                            )}
                            {automatic.reviewNeeded > 0 && (
                                <div className="space-y-1 text-sm">
                                    <p>
                                        {t(
                                            'ai_domain_layout.incremental_review',
                                            {
                                                count: automatic.reviewNeeded,
                                            }
                                        )}
                                    </p>
                                    {tables
                                        .filter(
                                            (table) =>
                                                table.businessDomain
                                                    ?.confidence === 'low'
                                        )
                                        .map((table) => (
                                            <p key={table.id}>
                                                {table.name}:{' '}
                                                {table.businessDomain!.reason}
                                            </p>
                                        ))}
                                </div>
                            )}
                            {preview && !stale && (
                                <section className="space-y-2 rounded-lg border p-3">
                                    <label className="block space-y-2 text-sm">
                                        <span>
                                            {t(
                                                'ai_domain_layout.studio.adjust'
                                            )}
                                        </span>
                                        <Textarea
                                            rows={3}
                                            maxLength={4000}
                                            value={instruction}
                                            onChange={(e) =>
                                                setInstruction(e.target.value)
                                            }
                                            disabled={busy || saving}
                                            placeholder={t(
                                                'ai_domain_layout.studio.adjust_placeholder'
                                            )}
                                        />
                                    </label>
                                    <p className="text-xs text-muted-foreground">
                                        {t(
                                            'ai_domain_layout.studio.session_note'
                                        )}
                                    </p>
                                </section>
                            )}
                            <AIExecutionDetails
                                runs={runs}
                                active={busy || placing}
                                stage={
                                    placing
                                        ? (layoutProgress?.stage ?? 'layout')
                                        : undefined
                                }
                            />
                            <AIModelSelect
                                label={t('ai_domain_layout.model_choice')}
                                connections={connections}
                                value={primarySelection}
                                disabled={busy || saving || !preferencesReady}
                                onChange={(selection) => {
                                    if (!selection) return;
                                    setConnection(selection.connection);
                                    setModel(selection.model);
                                    const incremental =
                                        lightSelection(
                                            connections,
                                            selection.connection
                                        ) ?? selection;
                                    setIncrementalConnection(
                                        incremental.connection
                                    );
                                    setIncrementalModel(incremental.model);
                                    setError('');
                                }}
                            />
                            {!config && (
                                <p className="text-xs text-muted-foreground">
                                    {t('ai_domain_layout.checking')}
                                </p>
                            )}
                            {config && !selectedAvailable && (
                                <p className="text-xs text-muted-foreground">
                                    {t('ai_domain_layout.key_required')}
                                </p>
                            )}
                            {!preview && (
                                <label className="block space-y-2 text-sm">
                                    <span>
                                        {t('ai_domain_layout.guidance')}
                                    </span>
                                    <Textarea
                                        value={guidance}
                                        onChange={(e) => {
                                            setGuidance(e.target.value);
                                            setPreview(undefined);
                                        }}
                                        placeholder={t(
                                            'ai_domain_layout.guidance_placeholder'
                                        )}
                                        maxLength={4000}
                                        disabled={
                                            busy || saving || !preferencesReady
                                        }
                                        rows={3}
                                    />
                                </label>
                            )}
                            <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
                                <label className="flex items-center gap-2 text-sm">
                                    <Checkbox
                                        checked={autoArrange}
                                        disabled={
                                            busy || saving || !preferencesReady
                                        }
                                        onCheckedChange={(checked) => {
                                            void saveAutomaticPreference(
                                                checked === true
                                            );
                                        }}
                                    />
                                    {t('ai_domain_layout.auto_arrange')}
                                </label>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={
                                        busy ||
                                        saving ||
                                        !preferencesReady ||
                                        !selectedAvailable ||
                                        (autoArrange &&
                                            !canUseSelection(connections, {
                                                connection:
                                                    incrementalConnection,
                                                model: incrementalModel,
                                            }))
                                    }
                                    onClick={() => void savePreferences()}
                                >
                                    {t('ai_domain_layout.save_preferences')}
                                </Button>
                            </div>
                            {preferencesSaved && (
                                <p
                                    role="status"
                                    className="text-xs text-muted-foreground"
                                >
                                    {t('ai_domain_layout.preferences_saved')}
                                </p>
                            )}
                            <details className="group space-y-3 rounded-md border px-3 py-2">
                                <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium [&::-webkit-details-marker]:hidden">
                                    {t('ai_domain_layout.layout_options')}
                                    <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
                                </summary>
                                <AIModelSelect
                                    label={t(
                                        'ai_domain_layout.incremental_model'
                                    )}
                                    lightweight
                                    connections={connections}
                                    value={{
                                        connection: incrementalConnection,
                                        model: incrementalModel,
                                    }}
                                    disabled={
                                        busy || saving || !preferencesReady
                                    }
                                    onChange={(selection) => {
                                        if (selection) {
                                            setIncrementalConnection(
                                                selection.connection
                                            );
                                            setIncrementalModel(
                                                selection.model
                                            );
                                        }
                                    }}
                                />
                                <p className="text-xs text-muted-foreground">
                                    {t('ai_domain_layout.auto_arrange_help')}
                                </p>
                                <label className="flex items-center gap-2 text-sm">
                                    <Checkbox
                                        checked={includeComments}
                                        disabled={
                                            busy || saving || !preferencesReady
                                        }
                                        onCheckedChange={(checked) => {
                                            setIncludeComments(
                                                checked === true
                                            );
                                            setPreview(undefined);
                                            setError('');
                                        }}
                                    />
                                    {t('ai_domain_layout.include_comments')}
                                </label>
                                <label className="flex items-center gap-2 text-sm">
                                    <Checkbox
                                        checked={preserveAreas}
                                        onCheckedChange={(checked) =>
                                            setPreserveAreas(checked === true)
                                        }
                                        disabled={busy || saving}
                                    />
                                    {t('ai_domain_layout.preserve_areas')}
                                </label>
                                <p className="text-xs text-muted-foreground">
                                    {t(
                                        preserveAreas
                                            ? 'ai_domain_layout.area_kept'
                                            : 'ai_domain_layout.area_detached'
                                    )}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                    {t('ai_domain_layout.limits')}
                                </p>
                            </details>
                            <AIConnectionsPanel
                                connections={connections}
                                disabled={busy || saving}
                                loading={!config}
                                onRefresh={() =>
                                    setRefresh((value) => value + 1)
                                }
                                onSaveKey={saveKey}
                            />
                            <p className="text-xs leading-relaxed text-muted-foreground">
                                {t('ai_domain_layout.disclosure')}
                            </p>
                            {busy && (
                                <p
                                    role="status"
                                    className="flex items-center gap-2 text-sm"
                                >
                                    <Loader2 className="size-4 animate-spin" />
                                    {t('ai_domain_layout.generating')}
                                </p>
                            )}
                            {placing && (
                                <p
                                    role="status"
                                    className="text-sm text-muted-foreground"
                                >
                                    {t('ai_domain_layout.placing')}
                                </p>
                            )}
                            {(error || placementError || stale) && (
                                <p
                                    role="alert"
                                    className="text-sm text-destructive"
                                >
                                    {t(
                                        `ai_domain_layout.errors.${error || placementError || 'AI_LAYOUT_STALE'}`,
                                        {
                                            defaultValue: t(
                                                'ai_domain_layout.errors.AI_LAYOUT_FAILED'
                                            ),
                                        }
                                    )}
                                </p>
                            )}
                            {error === 'AI_LAYOUT_SAVE_FAILED' &&
                                retryFailedWrites && (
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        disabled={saving || readonly}
                                        onClick={() => void retrySaving()}
                                    >
                                        {t('ai_domain_layout.retry_saving')}
                                    </Button>
                                )}
                        </div>
                        <div
                            className="flex min-h-[440px] min-w-0 flex-col gap-3 overflow-hidden md:min-h-0"
                            role="region"
                            aria-label={t('ai_domain_layout.studio.map')}
                        >
                            <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                                <span>
                                    {t(
                                        preparedLayout
                                            ? 'ai_domain_layout.studio.candidate'
                                            : 'ai_domain_layout.studio.current'
                                    )}
                                </span>
                                <span className="tabular-nums">
                                    {t('ai_domain_layout.studio.coverage', {
                                        count:
                                            preparedLayout?.tables.length ??
                                            tables.length,
                                        total: tables.length,
                                        links: relationships.length,
                                    })}
                                </span>
                            </div>
                            <DomainLayoutPreview
                                fill
                                tables={preparedLayout?.tables ?? tables}
                                relationships={relationships}
                                areas={areas}
                                notes={notes}
                                clusters={preparedLayout?.clusters ?? []}
                                domains={
                                    preview?.result.domains ?? storedDomains
                                }
                                colors={colors}
                                routes={preparedLayout?.routes}
                            />
                            <div className="max-h-[35%] shrink-0 space-y-2 overflow-auto">
                                {preview && !stale && (
                                    <details className="space-y-3 rounded-md border p-3">
                                        <summary className="cursor-pointer text-sm font-medium">
                                            {t(
                                                'ai_domain_layout.studio.assignments',
                                                {
                                                    count: preview.result
                                                        .assignments.length,
                                                }
                                            )}
                                        </summary>
                                        {preview.result.guidanceStatus ===
                                            'ignored' && (
                                            <p
                                                role="status"
                                                className="text-sm text-muted-foreground"
                                            >
                                                {t(
                                                    'ai_domain_layout.guidance_ignored'
                                                )}
                                            </p>
                                        )}
                                        <p className="text-sm font-medium">
                                            {t('ai_domain_layout.preview', {
                                                count: preview.result.domains
                                                    .length,
                                            })}
                                        </p>
                                        <div className="flex flex-wrap gap-2">
                                            {preview.result.domains.map(
                                                (domain) => (
                                                    <span
                                                        key={domain.id}
                                                        className="rounded border px-2 py-1 text-xs"
                                                        style={{
                                                            borderColor:
                                                                colors.get(
                                                                    domain.id
                                                                ),
                                                        }}
                                                    >
                                                        {domain.name} ·{' '}
                                                        {
                                                            preview.result.assignments.filter(
                                                                (item) =>
                                                                    item.domainId ===
                                                                    domain.id
                                                            ).length
                                                        }
                                                    </span>
                                                )
                                            )}
                                        </div>
                                        <p className="text-xs text-muted-foreground">
                                            {t(
                                                'ai_domain_layout.taxonomy_help'
                                            )}
                                        </p>
                                        <Input
                                            aria-label={t(
                                                'ai_domain_layout.search'
                                            )}
                                            placeholder={t(
                                                'ai_domain_layout.search'
                                            )}
                                            value={search}
                                            onChange={(e) =>
                                                setSearch(e.target.value)
                                            }
                                        />
                                        <div className="max-h-72 space-y-2 overflow-y-auto">
                                            {preview.result.assignments
                                                .filter((item) => {
                                                    const table = byId.get(
                                                        item.tableId
                                                    )!;
                                                    return `${table.schema ?? ''}.${table.name}`
                                                        .toLowerCase()
                                                        .includes(
                                                            search.toLowerCase()
                                                        );
                                                })
                                                .map((item) => {
                                                    const table = byId.get(
                                                        item.tableId
                                                    )!;
                                                    const name = `${table.schema ? `${table.schema}.` : ''}${table.name}`;
                                                    return (
                                                        <div
                                                            key={item.tableId}
                                                            className="space-y-1 rounded border p-2 text-sm"
                                                        >
                                                            <div className="flex flex-wrap items-center gap-2">
                                                                <span
                                                                    className="size-3 shrink-0 rounded-full"
                                                                    style={{
                                                                        backgroundColor:
                                                                            item.role ===
                                                                            'taxonomy'
                                                                                ? taxonomyColor
                                                                                : colors.get(
                                                                                      item.domainId
                                                                                  ),
                                                                    }}
                                                                />
                                                                <span className="min-w-0 break-all font-medium">
                                                                    {name}
                                                                </span>
                                                                {item.confidence ===
                                                                    'low' && (
                                                                    <span className="text-xs text-muted-foreground">
                                                                        {t(
                                                                            'ai_domain_layout.low_confidence'
                                                                        )}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <p className="text-xs text-muted-foreground">
                                                                {item.reason}
                                                            </p>
                                                            <div className="flex flex-wrap items-center gap-3">
                                                                <select
                                                                    aria-label={t(
                                                                        'ai_domain_layout.domain_for',
                                                                        { name }
                                                                    )}
                                                                    className="max-w-full rounded border bg-background p-1 text-sm"
                                                                    value={
                                                                        item.domainId
                                                                    }
                                                                    disabled={
                                                                        saving ||
                                                                        busy ||
                                                                        placing
                                                                    }
                                                                    onChange={(
                                                                        e
                                                                    ) =>
                                                                        edit(
                                                                            item.tableId,
                                                                            {
                                                                                domainId:
                                                                                    e
                                                                                        .target
                                                                                        .value,
                                                                            }
                                                                        )
                                                                    }
                                                                >
                                                                    {preview.result.domains.map(
                                                                        (
                                                                            domain
                                                                        ) => (
                                                                            <option
                                                                                key={
                                                                                    domain.id
                                                                                }
                                                                                value={
                                                                                    domain.id
                                                                                }
                                                                            >
                                                                                {
                                                                                    domain.name
                                                                                }
                                                                            </option>
                                                                        )
                                                                    )}
                                                                </select>
                                                                <label className="flex items-center gap-1 text-xs">
                                                                    <input
                                                                        type="checkbox"
                                                                        checked={
                                                                            item.role ===
                                                                            'taxonomy'
                                                                        }
                                                                        disabled={
                                                                            saving ||
                                                                            busy ||
                                                                            placing
                                                                        }
                                                                        onChange={(
                                                                            e
                                                                        ) =>
                                                                            edit(
                                                                                item.tableId,
                                                                                {
                                                                                    role: e
                                                                                        .target
                                                                                        .checked
                                                                                        ? 'taxonomy'
                                                                                        : 'core',
                                                                                }
                                                                            )
                                                                        }
                                                                    />
                                                                    {t(
                                                                        'ai_domain_layout.taxonomy'
                                                                    )}
                                                                </label>
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                        </div>
                                    </details>
                                )}
                                {!preview && storedDomains.length > 0 && (
                                    <div className="space-y-2">
                                        <p className="text-sm font-medium">
                                            {t(
                                                'ai_domain_layout.stored_domains'
                                            )}
                                        </p>
                                        <div className="flex flex-wrap gap-2">
                                            {storedDomains.map((domain) => (
                                                <span
                                                    key={domain.id}
                                                    className="rounded border px-2 py-1 text-xs"
                                                    style={{
                                                        borderColor:
                                                            domain.color,
                                                    }}
                                                >
                                                    {domain.name} ·{' '}
                                                    {
                                                        tables.filter(
                                                            (table) =>
                                                                table
                                                                    .businessDomain
                                                                    ?.id ===
                                                                domain.id
                                                        ).length
                                                    }
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                    <DialogFooter className="gap-2">
                        <Button
                            variant="outline"
                            onClick={() => changeOpen(false)}
                            disabled={saving}
                        >
                            {t('ai_domain_layout.cancel')}
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={() =>
                                retryPlacement
                                    ? recoverPlacement()
                                    : void generate(!!preview && !restart)
                            }
                            disabled={
                                (!retryPlacement &&
                                    (!selectedAvailable ||
                                        !preferencesReady)) ||
                                busy ||
                                placing ||
                                saving ||
                                !tables.length ||
                                (!!preview &&
                                    !restart &&
                                    !retryPlacement &&
                                    (stale ||
                                        !preparedLayout ||
                                        !instruction.trim()))
                            }
                        >
                            {t(
                                retryPlacement
                                    ? 'ai_domain_layout.retry_placement'
                                    : restart
                                      ? 'ai_domain_layout.restart'
                                      : preview
                                        ? 'ai_domain_layout.studio.continue'
                                        : 'ai_domain_layout.generate'
                            )}
                        </Button>
                        {preview && (
                            <Button
                                onClick={() => void apply()}
                                disabled={
                                    stale ||
                                    busy ||
                                    saving ||
                                    readonly ||
                                    !preparedLayout
                                }
                            >
                                {t(
                                    saving
                                        ? 'ai_domain_layout.saving'
                                        : 'ai_domain_layout.apply'
                                )}
                            </Button>
                        )}
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
};
