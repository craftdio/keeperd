import type * as XYFlow from '@xyflow/react';
import React, { useContext } from 'react';
import {
    act,
    fireEvent,
    render,
    screen,
    waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DomainLayoutButton } from './domain-layout-button';
import { ChartDBProvider } from '@/context/chartdb-context/chartdb-provider';
import {
    chartDBContext,
    type ChartDBContext,
} from '@/context/chartdb-context/chartdb-context';
import { HistoryProvider } from '@/context/history-context/history-provider';
import {
    historyContext,
    type HistoryContext,
} from '@/context/history-context/history-context';
import { RedoUndoStackProvider } from '@/context/history-context/redo-undo-stack-provider';
import {
    redoUndoStackContext,
    type RedoUndoStackContext,
} from '@/context/history-context/redo-undo-stack-context';
import {
    storageContext,
    storageInitialValue,
    type StorageContext,
} from '@/context/storage-context/storage-context';
import type { Diagram } from '@/lib/domain/diagram';
import type { DBTable } from '@/lib/domain/db-table';
import type { DomainLayoutScope } from '@/lib/domain/business-domain';

const workerState = vi.hoisted(() => ({
    gate: undefined as Promise<void> | undefined,
}));

vi.mock('@/context/diff-context/use-diff', () => ({
    useDiff: () => ({
        hasDiff: false,
        events: { useSubscription: () => undefined },
    }),
}));
vi.mock('@xyflow/react', async (importOriginal) => ({
    ...(await importOriginal<typeof XYFlow>()),
    useReactFlow: () => ({ fitView: vi.fn() }),
}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string) => key,
        i18n: { language: 'en' },
    }),
}));
afterEach(() => {
    workerState.gate = undefined;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

const table = (id: string): DBTable => ({
    id,
    name: id,
    x: 0,
    y: 0,
    color: '#111111',
    fields: [
        {
            id: `${id}-id`,
            name: 'id',
            type: { id: 'bigint', name: 'bigint' },
            primaryKey: true,
            unique: true,
            nullable: false,
            createdAt: 0,
        },
    ],
    indexes: [],
    isView: false,
    createdAt: 0,
});
const fixture = (
    overrides: Partial<StorageContext> = {},
    metadata: Partial<Diagram> = {},
    respond?: (body: Record<string, unknown>) => unknown,
    catalog: unknown = { configured: true, model: 'test' }
) => {
    const tables = [table('edu'), table('schools')];
    const diagram = {
        id: 'diagram',
        name: 'Diagram',
        tables,
        relationships: [],
        dependencies: [],
        areas: [],
        notes: [],
        ...metadata,
    } as unknown as Diagram;
    const state = {} as {
        chart: ChartDBContext;
        history: HistoryContext;
        stack: RedoUndoStackContext;
    };
    const Probe = () => {
        state.chart = useContext(chartDBContext);
        state.history = useContext(historyContext);
        state.stack = useContext(redoUndoStackContext);
        return null;
    };
    const fetch = vi.fn(async (_url: unknown, options?: RequestInit) => ({
        ok: true,
        json: async () =>
            options?.method === 'POST'
                ? respond
                    ? await respond(JSON.parse(options.body as string))
                    : {
                          model: 'test',
                          domains: [{ id: 'education', name: 'Education' }],
                          assignments: tables.map((t) => ({
                              tableId: t.id,
                              domainId: 'education',
                              role: 'core',
                              confidence: 'high',
                              reason: `Evidence ${t.id}`,
                          })),
                      }
                : typeof catalog === 'function'
                  ? catalog()
                  : catalog,
    }));
    vi.stubGlobal('fetch', fetch);
    render(
        <storageContext.Provider
            value={{ ...storageInitialValue, ...overrides }}
        >
            <RedoUndoStackProvider>
                <ChartDBProvider diagram={diagram}>
                    <HistoryProvider>
                        <DomainLayoutButton />
                        <Probe />
                    </HistoryProvider>
                </ChartDBProvider>
            </RedoUndoStackProvider>
        </storageContext.Provider>
    );
    return { state, tables, fetch, diagram };
};
const classify = async () => {
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    await waitFor(() =>
        expect(
            screen.getByRole('button', { name: 'ai_domain_layout.generate' })
        ).toBeEnabled()
    );
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.generate' })
    );
    await screen.findByText('Evidence edu');
};

const education = {
    id: 'education',
    name: 'Education',
    color: '#0FA958',
    role: 'core' as const,
    confidence: 'high' as const,
    reason: 'Schools',
};
const incrementalPlan = (newDomain = false) => ({
    model: 'gpt-6-luna',
    domains: [
        {
            id: newDomain ? 'billing' : 'education',
            name: newDomain ? 'Billing' : 'Education',
        },
    ],
    assignments: [
        {
            tableId: 'edu',
            domainId: newDomain ? 'billing' : 'education',
            role: 'core',
            confidence: 'high',
            reason: newDomain
                ? 'Independent invoice lifecycle'
                : 'School enrollment',
        },
    ],
});
const postCalls = (fetch: ReturnType<typeof vi.fn>) =>
    fetch.mock.calls.filter(([, options]) => options?.method === 'POST');
const automaticFixture = (
    overrides: Partial<StorageContext> = {},
    respond: (body: Record<string, unknown>) => unknown = () =>
        incrementalPlan(),
    otherTables: DBTable[] = []
) => {
    vi.stubEnv('VITE_LOCAL_ERD', 'true');
    const school = {
        ...table('schools'),
        businessDomain: education,
        color: education.color,
        x: 100,
        y: 100,
    };
    const fresh = { ...table('edu'), x: 100, y: 999999 };
    const putTable = vi.fn<StorageContext['putTable']>(async () => undefined);
    const getConfig = vi.fn(async () => ({
        defaultDiagramId: 'diagram',
        domainLayouts: {
            repo: {
                model: 'gpt-6.1-sol' as const,
                incrementalModel: 'gpt-6-luna' as const,
                autoArrange: true,
                includeComments: true,
            },
        },
    }));
    const f = fixture(
        {
            putTable,
            getConfig,
            getDomainLayoutScope: async () => ({
                key: 'repo',
                managed: true,
                domains: [education],
                pendingTableIds: ['edu'],
            }),
            ...overrides,
        },
        { tables: [school, ...otherTables, fresh] },
        respond
    );
    return { ...f, school, fresh, putTable, getConfig };
};

it('automatically places only imported new tables, persists their domain and supports one Undo/Redo without another request', async () => {
    const f = automaticFixture();
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    await waitFor(() =>
        expect(f.state.chart.tables[1].businessDomain?.id).toBe('education')
    );
    expect(f.state.chart.tables[0]).toEqual(f.school);
    expect(Math.abs(f.state.chart.tables[1].y - f.school.y)).toBeLessThan(1500);
    expect(f.putTable).toHaveBeenCalledTimes(1);
    expect(f.putTable.mock.calls[0][0]).toMatchObject({
        table: { id: 'edu', businessDomain: { id: 'education' } },
    });
    const body = JSON.parse(postCalls(f.fetch)[0][1]!.body as string);
    expect(body).toMatchObject({
        mode: 'incremental',
        model: 'gpt-6-luna',
        targetTableIds: ['edu'],
        existingAssignments: [{ tableId: 'schools', domainId: 'education' }],
    });
    await waitFor(() => expect(f.state.stack.undoStack).toHaveLength(1));
    await act(async () => f.state.history.undo());
    expect(f.state.chart.tables[1]).toEqual(f.fresh);
    await act(async () => f.state.history.redo());
    expect(f.state.chart.tables[1].businessDomain?.id).toBe('education');
    const applied = f.state.chart.currentDiagram;
    await act(async () => f.state.chart.loadDiagramFromData(applied));
    await act(async () => f.state.chart.addTable(table('manual-new')));
    expect(postCalls(f.fetch)).toHaveLength(1);
});

it('exposes the legacy spatial identity and places an unrelated-FK-free new table beside that topic', async () => {
    const distant = {
        ...table('billing'),
        x: 20000,
        y: 20000,
        businessDomain: { ...education, id: 'billing', name: 'Billing' },
    };
    const f = automaticFixture(
        {},
        (body) => {
            const existing = body.existingAssignments as {
                tableId: string;
                placementGroup: { id: string; name: string };
            }[];
            const topic = existing.find(
                (a) => a.tableId === 'schools'
            )!.placementGroup;
            expect(topic).toEqual({ id: 'education', name: 'Education' });
            return {
                ...incrementalPlan(),
                placementGroups: [topic],
                assignments: incrementalPlan().assignments.map((a) => ({
                    ...a,
                    placementGroupId: topic.id,
                })),
            };
        },
        [distant]
    );
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    await waitFor(() =>
        expect(
            f.state.chart.tables.find((t) => t.id === 'edu')?.businessDomain
                ?.placementGroup?.id
        ).toBe('education')
    );
    const added = f.state.chart.tables.find((t) => t.id === 'edu')!;
    expect(Math.hypot(added.x - f.school.x, added.y - f.school.y)).toBeLessThan(
        1500
    );
    expect(f.state.chart.tables.find((t) => t.id === 'schools')).toEqual(
        f.school
    );
    expect(f.state.chart.tables.find((t) => t.id === distant.id)).toEqual(
        distant
    );
});

it('saves selected models and repository opt-in only on Apply and Undo restores semantic assignments', async () => {
    const updateConfig = vi.fn<StorageContext['updateConfig']>(
        async () => undefined
    );
    const preferences = {
        model: 'gpt-6.1-sol' as const,
        incrementalModel: 'gpt-6-luna' as const,
        autoArrange: false,
        includeComments: true,
    };
    const f = fixture({
        updateConfig,
        getConfig: async () => ({
            defaultDiagramId: 'diagram',
            domainLayouts: { other: preferences },
        }),
        getDomainLayoutScope: async () => ({
            key: 'repo',
            managed: true,
            domains: [],
        }),
    });
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    await classify();
    expect(updateConfig).not.toHaveBeenCalled();
    fireEvent.change(
        screen.getByRole('combobox', {
            name: 'ai_domain_layout.incremental_model · ai_domain_layout.model_label',
        }),
        { target: { value: 'gpt-6.1-sol' } }
    );
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.apply' })
    );
    await waitFor(() => expect(updateConfig).toHaveBeenCalledTimes(1));
    expect(updateConfig.mock.calls[0][0]).toMatchObject({
        domainLayouts: {
            other: preferences,
            repo: {
                model: 'gpt-6.1-sol',
                incrementalModel: 'gpt-6.1-sol',
                autoArrange: true,
            },
        },
    });
    expect(
        f.state.chart.tables.every(
            (table) => table.businessDomain?.id === 'education'
        )
    ).toBe(true);
    await act(async () => f.state.history.undo());
    expect(f.state.chart.tables.every((table) => !table.businessDomain)).toBe(
        true
    );
    await act(async () => f.state.history.redo());
    expect(
        f.state.chart.tables.every(
            (table) => table.businessDomain?.id === 'education'
        )
    ).toBe(true);
});

it('uses the same domain colors in the preview, saved tables and semantic metadata', async () => {
    const tables = ['edu', 'schools', 'users', 'jobs', 'codes'].map(table);
    const domains = Array.from({ length: 4 }, (_, i) => ({
        id: `d${i}`,
        name: `Domain ${i}`,
    }));
    const f = fixture({}, { tables }, () => ({
        model: 'test',
        domains,
        assignments: tables.map((table, i) => ({
            tableId: table.id,
            domainId: `d${i % 4}`,
            role: i === 4 ? 'taxonomy' : 'core',
            confidence: 'high',
            reason: `Evidence ${table.id}`,
        })),
    }));
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    await classify();
    const legends = new Map(
        domains.map((domain) => [
            domain.id,
            screen.getByText(new RegExp(`^${domain.name} ·`)).style.borderColor,
        ])
    );
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.apply' })
    );
    await waitFor(() =>
        expect(
            f.state.chart.tables.every((table) => table.businessDomain)
        ).toBe(true)
    );
    for (const table of f.state.chart.tables) {
        const normalized = document.createElement('span');
        normalized.style.borderColor = table.businessDomain!.color;
        expect(legends.get(table.businessDomain!.id)).toBe(
            normalized.style.borderColor
        );
        expect(table.color).toBe(
            table.id === 'codes' ? '#94a3b8' : table.businessDomain!.color
        );
    }
});

it('can save model and auto-placement preferences without a classification call or table movement', async () => {
    const updateConfig = vi.fn<StorageContext['updateConfig']>(
        async () => undefined
    );
    const f = fixture({
        updateConfig,
        getDomainLayoutScope: async () => ({
            key: 'repo',
            managed: true,
            domains: [],
        }),
    });
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    await screen.findByRole('button', {
        name: 'ai_domain_layout.save_preferences',
    });
    await waitFor(() =>
        expect(
            screen.getByRole('button', {
                name: 'ai_domain_layout.save_preferences',
            })
        ).toBeEnabled()
    );
    fireEvent.change(
        screen.getByRole('combobox', {
            name: 'ai_domain_layout.model_choice · ai_domain_layout.model_label',
        }),
        { target: { value: 'gpt-6-luna' } }
    );
    fireEvent.click(
        screen.getByRole('checkbox', { name: 'ai_domain_layout.auto_arrange' })
    );
    await waitFor(() =>
        expect(
            screen.getByRole('button', {
                name: 'ai_domain_layout.save_preferences',
            })
        ).toBeEnabled()
    );
    fireEvent.click(
        screen.getByRole('button', {
            name: 'ai_domain_layout.save_preferences',
        })
    );
    await screen.findByText('ai_domain_layout.preferences_saved');
    expect(updateConfig.mock.calls.at(-1)![0]).toMatchObject({
        domainLayouts: {
            repo: {
                model: 'gpt-6-luna',
                incrementalModel: 'gpt-6-luna',
                autoArrange: false,
            },
        },
    });
    expect(
        f.fetch.mock.calls.filter(([, options]) => options?.method === 'POST')
    ).toHaveLength(0);
    expect(f.state.chart.tables).toEqual(f.tables);
    expect(f.state.stack.undoStack).toHaveLength(0);
});

it('waits for saved repository model preferences before allowing a paid request', async () => {
    let resolve!: (
        value: Awaited<ReturnType<StorageContext['getConfig']>>
    ) => void;
    const pending = new Promise<
        Awaited<ReturnType<StorageContext['getConfig']>>
    >((r) => {
        resolve = r;
    });
    const f = fixture({
        getConfig: async () => pending,
        getDomainLayoutScope: async () => ({
            key: 'repo',
            managed: true,
            domains: [],
        }),
    });
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    const model = await screen.findByRole('combobox', {
        name: 'ai_domain_layout.model_choice · ai_domain_layout.model_label',
    });
    expect(model).toBeDisabled();
    expect(
        screen.getByRole('button', { name: 'ai_domain_layout.generate' })
    ).toBeDisabled();
    await act(async () =>
        resolve({
            defaultDiagramId: 'diagram',
            domainLayouts: {
                repo: {
                    model: 'gpt-6-luna',
                    incrementalModel: 'gpt-6-luna',
                    autoArrange: false,
                    includeComments: true,
                },
            },
        })
    );
    expect(model).toHaveValue('gpt-6-luna');
    expect(model).toBeEnabled();
    expect(
        f.fetch.mock.calls.filter(([, options]) => options?.method === 'POST')
    ).toHaveLength(0);
});

it('lets the user cancel automatic classification from the toolbar and ignores the late result', async () => {
    let resolve!: (value: unknown) => void;
    const pending = new Promise((r) => {
        resolve = r;
    });
    const f = automaticFixture({}, () => pending);
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    await waitFor(() => expect(postCalls(f.fetch)).toHaveLength(1));
    const signal = postCalls(f.fetch)[0][1]!.signal!;
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    expect(signal.aborted).toBe(true);
    await screen.findByText('ai_domain_layout.errors.AI_LAYOUT_CANCELLED');
    await act(async () => resolve(incrementalPlan()));
    expect(f.state.chart.tables[1]).toEqual(f.fresh);
    expect(f.putTable).not.toHaveBeenCalled();
});

it('creates a new domain without moving or recoloring existing tables', async () => {
    const f = automaticFixture({}, () => incrementalPlan(true));
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    await waitFor(() =>
        expect(f.state.chart.tables[1].businessDomain?.id).toBe('billing')
    );
    expect(f.state.chart.tables[1].businessDomain?.name).toBe('Billing');
    expect(f.state.chart.tables[1].color).not.toBe(f.school.color);
    expect(f.state.chart.tables[0]).toEqual(f.school);
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    expect(
        await screen.findByText('ai_domain_layout.stored_domains')
    ).toBeInTheDocument();
    expect(screen.getByText(/Billing ·/)).toBeInTheDocument();
    expect(
        f.fetch.mock.calls.filter(([, options]) => options?.method === 'POST')
    ).toHaveLength(1);
});

it('accepts valid snapshots with omitted optional empty collections', async () => {
    const f = automaticFixture();
    await act(async () =>
        f.state.chart.loadDiagramFromData({
            ...f.diagram,
            relationships: undefined,
            areas: undefined,
            notes: undefined,
        })
    );
    await waitFor(() =>
        expect(f.state.chart.tables[1].businessDomain?.id).toBe('education')
    );
    expect(f.state.chart.tables[0]).toEqual(f.school);
});

it('does not let imported metadata enable paid requests without saved repository consent', async () => {
    const f = automaticFixture({
        getConfig: async () => ({ defaultDiagramId: '' }),
    });
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(postCalls(f.fetch)).toHaveLength(0);
    expect(f.putTable).not.toHaveBeenCalled();
});

it('leaves old unclassified tables fixed and classifies only tables recorded as new by Sync', async () => {
    const old = { ...table('old-unclassified'), x: 800, y: 700 };
    let pendingTableIds = ['edu'];
    const f = automaticFixture(
        {
            getDomainLayoutScope: async () => ({
                key: 'repo',
                managed: true,
                domains: [education],
                pendingTableIds,
            }),
        },
        undefined,
        [old]
    );
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    await waitFor(() =>
        expect(
            f.state.chart.tables.find((table) => table.id === 'edu')
                ?.businessDomain?.id
        ).toBe('education')
    );
    expect(f.state.chart.tables.find((table) => table.id === old.id)).toEqual(
        old
    );
    expect(
        JSON.parse(postCalls(f.fetch)[0][1]!.body as string).targetTableIds
    ).toEqual(['edu']);
    const undone = {
        ...f.state.chart.currentDiagram,
        tables: [f.school, old, f.fresh],
    };
    pendingTableIds = [];
    await act(async () => f.state.chart.loadDiagramFromData(undone));
    expect(
        f.fetch.mock.calls.filter(([, options]) => options?.method === 'POST')
    ).toHaveLength(1);
    expect(f.state.chart.tables).toEqual([f.school, old, f.fresh]);
});

it('discards an incremental result if the user edits the diagram before it returns', async () => {
    let resolve!: (value: unknown) => void;
    const pending = new Promise((r) => {
        resolve = r;
    });
    const f = automaticFixture({}, () => pending);
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    await waitFor(() => expect(postCalls(f.fetch)).toHaveLength(1));
    await act(async () => f.state.chart.updateTable('schools', { x: 222 }));
    await act(async () => resolve(incrementalPlan()));
    expect(f.state.chart.tables[0].x).toBe(222);
    expect(f.state.chart.tables[1]).toEqual(f.fresh);
    expect(
        await screen.findByText('ai_domain_layout.incremental_failed')
    ).toBeInTheDocument();
});

it('aborts an automatic request on branch switch and ignores a late response', async () => {
    let resolve!: (value: unknown) => void;
    const pending = new Promise((r) => {
        resolve = r;
    });
    const f = automaticFixture({}, () => pending);
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    await waitFor(() => expect(postCalls(f.fetch)).toHaveLength(1));
    const signal = postCalls(f.fetch)[0][1]!.signal!;
    await act(async () =>
        f.state.chart.loadDiagramFromData({
            ...f.diagram,
            id: 'other-branch',
            tables: [],
        })
    );
    expect(signal.aborted).toBe(true);
    await act(async () => resolve(incrementalPlan()));
    expect(f.state.chart.tables).toEqual([]);
    expect(f.putTable).not.toHaveBeenCalled();
});

it('keeps Undo after an automatic save failure and retries persistence without a second paid request', async () => {
    const save = vi.fn<StorageContext['putTable']>(async () => {
        throw new Error('disk full');
    });
    const f = automaticFixture({ putTable: save });
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    await screen.findByText('ai_domain_layout.incremental_failed');
    expect(f.state.chart.tables[1].businessDomain?.id).toBe('education');
    expect(f.state.stack.undoStack).toHaveLength(1);
    save.mockResolvedValue(undefined);
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    await screen.findByText('ai_domain_layout.errors.AI_LAYOUT_SAVE_FAILED');
    fireEvent.click(
        screen.getByRole('button', {
            name: 'ai_domain_layout.incremental_retry',
        })
    );
    await screen.findByText('ai_domain_layout.incremental_applied');
    expect(
        f.fetch.mock.calls.filter(([, options]) => options?.method === 'POST')
    ).toHaveLength(1);
    expect(f.state.stack.undoStack).toHaveLength(1);
});

it('uses server write recovery for incremental retry without reapplying or classifying again', async () => {
    const recover = vi.fn(async () => undefined);
    const putTable = vi.fn<StorageContext['putTable']>(async () => {
        throw new Error('server writes halted');
    });
    const f = automaticFixture({ putTable, retryFailedWrites: recover });
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    await screen.findByText('ai_domain_layout.incremental_failed');
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    fireEvent.click(
        await screen.findByRole('button', {
            name: 'ai_domain_layout.incremental_retry',
        })
    );
    await screen.findByText('ai_domain_layout.incremental_applied');
    expect(recover).toHaveBeenCalledTimes(1);
    expect(putTable).toHaveBeenCalledTimes(1);
    expect(
        f.fetch.mock.calls.filter(([, options]) => options?.method === 'POST')
    ).toHaveLength(1);
    expect(f.state.stack.undoStack).toHaveLength(1);
});

it.each([false, true])(
    'recovers storage before retrying classification after Undo (recovery succeeds: %s)',
    async (succeeds) => {
        const putTable = vi.fn<StorageContext['putTable']>(async () => {
            throw new Error('server writes halted');
        });
        const recover = vi.fn(async () => {
            if (!succeeds) throw new Error('revision conflict');
            putTable.mockResolvedValue(undefined);
        });
        const f = automaticFixture({ putTable, retryFailedWrites: recover });
        await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
        await screen.findByText('ai_domain_layout.incremental_failed');
        await act(async () => {
            await expect(f.state.history.undo()).rejects.toThrow(
                'server writes halted'
            );
        });
        expect(f.state.chart.tables[1].businessDomain).toBeFalsy();
        fireEvent.click(
            screen.getByRole('button', { name: 'ai_domain_layout.title' })
        );
        fireEvent.click(
            await screen.findByRole('button', {
                name: 'ai_domain_layout.incremental_retry',
            })
        );
        await waitFor(() => expect(recover).toHaveBeenCalledTimes(1));
        if (succeeds)
            await screen.findByText('ai_domain_layout.incremental_applied');
        else {
            fireEvent.click(
                await screen.findByText('ai_domain_layout.incremental_failed')
            );
            await screen.findByText(
                'ai_domain_layout.errors.AI_LAYOUT_SAVE_FAILED'
            );
        }
        expect(
            f.fetch.mock.calls.filter(
                ([, options]) => options?.method === 'POST'
            )
        ).toHaveLength(succeeds ? 2 : 1);
    }
);

it('does not classify after cancellation while retry is recovering an undone save', async () => {
    let finish!: () => void;
    const recovery = new Promise<void>((resolve) => {
        finish = resolve;
    });
    const recover = vi.fn(() => recovery);
    const putTable = vi.fn<StorageContext['putTable']>(async () => {
        throw new Error('halted');
    });
    const f = automaticFixture({ putTable, retryFailedWrites: recover });
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    await screen.findByText('ai_domain_layout.incremental_failed');
    await act(async () => {
        await expect(f.state.history.undo()).rejects.toThrow('halted');
    });
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    fireEvent.click(
        await screen.findByRole('button', {
            name: 'ai_domain_layout.incremental_retry',
        })
    );
    await waitFor(() => expect(recover).toHaveBeenCalledTimes(1));
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    await act(async () => finish());
    expect(
        f.fetch.mock.calls.filter(([, options]) => options?.method === 'POST')
    ).toHaveLength(1);
    expect(f.state.chart.tables[1].businessDomain).toBeFalsy();
});

it('offers explicit server recovery after full Apply without another AI call or Undo entry', async () => {
    const recover = vi.fn(async () => undefined);
    const putTable = vi.fn().mockRejectedValue(new Error('disk full'));
    const f = fixture({ putTable, retryFailedWrites: recover });
    await classify();
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.apply' })
    );
    await screen.findByText('ai_domain_layout.errors.AI_LAYOUT_SAVE_FAILED');
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.retry_saving' })
    );
    await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
    expect(recover).toHaveBeenCalledTimes(1);
    expect(putTable).toHaveBeenCalledTimes(2);
    expect(
        f.fetch.mock.calls.filter(([, options]) => options?.method === 'POST')
    ).toHaveLength(1);
    expect(f.state.stack.undoStack).toHaveLength(1);
});

it('retains an undo action and the save error when real provider persistence rejects', async () => {
    const putTable = vi
        .fn()
        .mockRejectedValue(new Error('storage unavailable'));
    const { state, tables } = fixture({
        putTable,
        updateDiagram: vi.fn().mockResolvedValue(undefined),
    });
    await classify();
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.apply' })
    );
    await waitFor(() => expect(putTable).toHaveBeenCalledTimes(2));
    await waitFor(() =>
        expect(
            screen.getByRole('button', { name: 'ai_domain_layout.apply' })
        ).not.toHaveTextContent('ai_domain_layout.saving')
    );
    expect({
        alert: screen.getByRole('alert').textContent,
        undo: state.stack.undoStack.length,
    }).toEqual({
        alert: 'ai_domain_layout.errors.AI_LAYOUT_SAVE_FAILED',
        undo: 1,
    });
    expect(state.chart.tables).not.toEqual(tables);
    putTable.mockResolvedValue(undefined);
    await act(async () => state.history.undo());
    expect(state.chart.tables).toEqual(tables);
    expect(state.stack.redoStack).toHaveLength(1);
});

it('classifies after the real provider removes a field referenced by a relationship', async () => {
    const { state, fetch } = fixture(
        {},
        {
            relationships: [
                {
                    id: 'r1',
                    name: 'fk',
                    sourceTableId: 'edu',
                    sourceFieldId: 'edu-id',
                    targetTableId: 'schools',
                    targetFieldId: 'schools-id',
                    sourceCardinality: 'many',
                    targetCardinality: 'one',
                    createdAt: 0,
                },
            ],
        }
    );
    await act(async () => state.chart.removeField('edu', 'edu-id'));
    expect(state.chart.relationships).toHaveLength(1);
    await classify();
    const options = fetch.mock.calls.find(
        ([, request]) => request?.method === 'POST'
    )![1]!;
    const body = JSON.parse(options.body as string);
    expect(body.relationships).toEqual([]);
    expect(body.tables).toHaveLength(2);
    expect(
        body.tables.find((t: { id: string }) => t.id === 'edu').fields
    ).toEqual([]);
});

vi.mock('@/lib/business-map-worker', async () => {
    const { arrangeDomainTables } = await import('@/lib/domain-layout');
    const { routingGeometry } = await import('@/lib/business-map-routing');
    return {
        arrangeBusinessMap: async (
            input: Parameters<typeof arrangeDomainTables>[0]
        ) => {
            if (workerState.gate) await workerState.gate;
            const result = arrangeDomainTables(input);
            return {
                ...result,
                classification: input.classification,
                routes: [],
                geometry: routingGeometry(
                    result.tables,
                    input.relationships,
                    input.notes
                ),
            };
        },
        cachedRoutes: () => undefined,
    };
});

const cliCatalog = {
    configured: true,
    model: 'gpt-6.1-sol',
    connections: [
        {
            id: 'codex-cli',
            label: 'Codex CLI',
            kind: 'cli',
            status: 'ready',
            source: 'cli_aliases',
            models: ['gpt-6.1-sol', 'gpt-6-luna'].map((id) => ({
                id,
                name: id,
            })),
        },
    ],
};
const defaultAutomation = async (
    tables: DBTable[],
    scope: DomainLayoutScope,
    overrides: Partial<StorageContext> = {},
    catalog: unknown = cliCatalog
) => {
    vi.stubEnv('VITE_LOCAL_ERD', 'true');
    const putTable = vi.fn<StorageContext['putTable']>(async () => undefined);
    const updateConfig = vi.fn<StorageContext['updateConfig']>(
        async () => undefined
    );
    const f = fixture(
        {
            getConfig: async () => ({ defaultDiagramId: 'diagram' }),
            getDomainLayoutScope: async () => scope,
            putTable,
            updateConfig,
            ...overrides,
        },
        { tables },
        (body) => {
            const ids = (body.targetTableIds ??
                (body.tables as DBTable[]).map((t) => t.id)) as string[];
            return {
                model: 'test',
                domains: [{ id: 'education', name: 'Education' }],
                placementGroups: [{ id: 'school', name: 'School' }],
                assignments: ids.map((tableId, i) => ({
                    tableId,
                    domainId: 'education',
                    placementGroupId: 'school',
                    role: 'core',
                    layoutRole: i ? 'detail' : 'root',
                    anchorTableId: i ? ids[0] : null,
                    confidence: 'high',
                    reason: 'School records',
                })),
            };
        },
        catalog
    );
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    return { ...f, putTable, updateConfig };
};
it('automatically arranges the first schema with a connected CLI and no Apply or saved settings, then supports Undo/Redo', async () => {
    const tables = [table('schools'), table('edu')];
    const scope = {
        key: 'repo',
        managed: true,
        domains: [],
        preserveLayout: false,
        initialized: false,
        pendingTableIds: tables.map((t) => t.id),
    };
    const f = await defaultAutomation(tables, scope);
    await waitFor(() =>
        expect(f.state.chart.tables.every((t) => t.businessDomain)).toBe(true)
    );
    expect(postCalls(f.fetch)).toHaveLength(1);
    const body = JSON.parse(postCalls(f.fetch)[0][1]!.body as string);
    expect(body).toMatchObject({
        connection: 'codex-cli',
        model: 'gpt-6.1-sol',
        currentLayout: { source: 'diagram' },
    });
    expect(body.mode).toBeUndefined();
    expect(f.state.chart.tables.some((t) => t.x !== 0 || t.y !== 0)).toBe(true);
    expect(f.updateConfig).not.toHaveBeenCalled();
    const arranged = f.state.chart.tables;
    await waitFor(() => expect(f.state.stack.undoStack).toHaveLength(1));
    await act(async () => f.state.history.undo());
    expect(f.state.chart.tables).toEqual(tables);
    await act(async () => f.state.history.redo());
    expect(f.state.chart.tables).toEqual(arranged);
    scope.initialized = true;
    scope.pendingTableIds = [];
    await act(async () =>
        f.state.chart.loadDiagramFromData({ ...f.diagram, tables })
    );
    expect(postCalls(f.fetch)).toHaveLength(1);
});
it('automatically bootstraps an unclassified manual layout and moves only the new table', async () => {
    const school = { ...table('schools'), x: 8000, y: 7000, color: '#1289ab' };
    const fresh = { ...table('edu'), x: 100, y: 999999 };
    const f = await defaultAutomation([school, fresh], {
        key: 'repo',
        managed: true,
        domains: [],
        preserveLayout: true,
        initialized: false,
        pendingTableIds: [fresh.id],
    });
    await waitFor(() =>
        expect(f.state.chart.tables.every((t) => t.businessDomain)).toBe(true)
    );
    expect(f.state.chart.tables[0]).toMatchObject(school);
    expect(f.state.chart.tables[1].color).toBe(school.color);
    expect(
        Math.hypot(
            f.state.chart.tables[1].x - school.x,
            f.state.chart.tables[1].y - school.y
        )
    ).toBeLessThan(1500);
    expect(postCalls(f.fetch)).toHaveLength(1);
    expect(f.updateConfig).not.toHaveBeenCalled();
});
it('classifies a manually arranged standalone ERD without moving its existing tables', async () => {
    const tables = [
        { ...table('schools'), x: 8000, y: 7000 },
        { ...table('edu'), x: 8500, y: 7000 },
    ];
    const f = await defaultAutomation(tables, {
        key: 'diagram:diagram',
        managed: false,
        domains: [],
        preserveLayout: true,
        initialized: false,
        pendingTableIds: [],
    });
    await waitFor(() =>
        expect(f.state.chart.tables.every((t) => t.businessDomain)).toBe(true)
    );
    expect(f.state.chart.tables.map((t) => [t.x, t.y, t.color])).toEqual(
        tables.map((t) => [t.x, t.y, t.color])
    );
    expect(postCalls(f.fetch)).toHaveLength(1);
});
it('honors an explicit opt-out before metadata discovery or any paid request', async () => {
    const tables = [table('schools')];
    const f = await defaultAutomation(
        tables,
        { key: 'repo', managed: true, domains: [], preserveLayout: false },
        {
            getConfig: async () => ({
                defaultDiagramId: 'diagram',
                domainLayouts: {
                    repo: {
                        model: 'gpt-6.1-sol',
                        incrementalModel: 'gpt-6-luna',
                        autoArrange: false,
                        includeComments: true,
                    },
                },
            }),
        }
    );
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(f.fetch).not.toHaveBeenCalled();
    expect(f.putTable).not.toHaveBeenCalled();
});
it('does not silently use an API key when no CLI is available for default automation', async () => {
    const f = await defaultAutomation(
        [table('schools')],
        { key: 'repo', managed: true, domains: [], preserveLayout: false },
        {},
        { configured: true, model: 'gpt-6.1-sol' }
    );
    await screen.findByText('ai_domain_layout.incremental_failed');
    expect(postCalls(f.fetch)).toHaveLength(0);
    expect(f.putTable).not.toHaveBeenCalled();
});
it('discards an initial automatic layout if the user edits the ERD while the worker is computing', async () => {
    let release!: () => void;
    workerState.gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    const f = await defaultAutomation([table('schools'), table('edu')], {
        key: 'repo',
        managed: true,
        domains: [],
        preserveLayout: false,
    });
    await waitFor(() => expect(postCalls(f.fetch)).toHaveLength(1));
    await act(async () => f.state.chart.updateTable('schools', { x: 555 }));
    await act(async () => release());
    await screen.findByText('ai_domain_layout.incremental_failed');
    expect(f.state.chart.tables[0].x).toBe(555);
    expect(f.state.chart.tables.every((t) => !t.businessDomain)).toBe(true);
    expect(postCalls(f.fetch)).toHaveLength(1);
});

it('uses a saved computer CLI model on a new repository without requiring repository settings', async () => {
    const f = await defaultAutomation(
        [table('schools')],
        { key: 'repo', managed: true, domains: [], preserveLayout: false },
        {
            getConfig: async () => ({
                defaultDiagramId: 'diagram',
                aiDefaults: {
                    connection: 'codex-cli',
                    model: 'gpt-6-luna',
                    incrementalConnection: 'codex-cli',
                    incrementalModel: 'gpt-6-luna',
                },
            }),
        }
    );
    await waitFor(() =>
        expect(f.state.chart.tables[0].businessDomain).toBeDefined()
    );
    expect(JSON.parse(postCalls(f.fetch)[0][1]!.body as string)).toMatchObject({
        connection: 'codex-cli',
        model: 'gpt-6-luna',
    });
});
it('automatically arranges a table added to an empty standalone diagram after it is saved', async () => {
    const scope: DomainLayoutScope = {
        key: 'diagram:diagram',
        managed: false,
        domains: [],
        preserveLayout: true,
        pendingTableIds: [],
    };
    const f = await defaultAutomation([], scope);
    scope.pendingTableIds = ['schools'];
    await act(async () => f.state.chart.addTables([table('schools')]));
    await waitFor(() =>
        expect(f.state.chart.tables[0]?.businessDomain).toBeDefined()
    );
    expect(postCalls(f.fetch)).toHaveLength(1);
});
it('persists an automatic-layout opt-out immediately without overwriting model defaults or invoking classification', async () => {
    const f = await defaultAutomation([table('schools')], {
        key: 'repo',
        managed: true,
        domains: [],
        preserveLayout: false,
        initialized: true,
        pendingTableIds: [],
    });
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    await screen.findByRole('checkbox', {
        name: 'ai_domain_layout.auto_arrange',
    });
    fireEvent.click(
        screen.getByRole('checkbox', { name: 'ai_domain_layout.auto_arrange' })
    );
    await waitFor(() => expect(f.updateConfig).toHaveBeenCalled());
    expect(f.updateConfig.mock.calls[0][0]).toEqual({
        domainLayouts: { repo: { autoArrange: false } },
    });
    expect(postCalls(f.fetch)).toHaveLength(0);
});

for (const succeeds of [false, true])
    it(`retries only the automatic switch after its save fails and retains repeated failures (success: ${succeeds})`, async () => {
        const updateConfig = vi
            .fn<StorageContext['updateConfig']>()
            .mockRejectedValueOnce(new Error('save failed'));
        if (succeeds) updateConfig.mockResolvedValue(undefined);
        else updateConfig.mockRejectedValue(new Error('still failed'));
        const recover = vi.fn(async () => undefined);
        const f = await defaultAutomation(
            [table('schools')],
            {
                key: 'repo',
                managed: true,
                domains: [],
                preserveLayout: true,
                initialized: true,
                pendingTableIds: [],
            },
            { updateConfig, retryFailedWrites: recover }
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'ai_domain_layout.title' })
        );
        const toggle = await screen.findByRole('checkbox', {
            name: 'ai_domain_layout.auto_arrange',
        });
        fireEvent.click(toggle);
        await screen.findByText(
            'ai_domain_layout.errors.AI_LAYOUT_SAVE_FAILED'
        );
        fireEvent.click(
            screen.getByRole('button', {
                name: 'ai_domain_layout.retry_saving',
            })
        );
        await waitFor(() => expect(updateConfig).toHaveBeenCalledTimes(2));
        expect(recover).toHaveBeenCalledTimes(1);
        for (const [value] of updateConfig.mock.calls)
            expect(value).toEqual({
                domainLayouts: { repo: { autoArrange: false } },
            });
        if (succeeds)
            await waitFor(() =>
                expect(
                    screen.queryByText(
                        'ai_domain_layout.errors.AI_LAYOUT_SAVE_FAILED'
                    )
                ).not.toBeInTheDocument()
            );
        else
            expect(
                await screen.findByText(
                    'ai_domain_layout.errors.AI_LAYOUT_SAVE_FAILED'
                )
            ).toBeInTheDocument();
        expect(postCalls(f.fetch)).toHaveLength(0);
    });

it('does not replace a cancelled manual preview with a new background auto-apply of the same schema', async () => {
    let release!: (value: unknown) => void;
    const firstMetadata = new Promise((resolve) => {
        release = resolve;
    });
    let gets = 0;
    const f = await defaultAutomation(
        [table('schools')],
        { key: 'repo', managed: true, domains: [], preserveLayout: false },
        {},
        () => (++gets === 1 ? firstMetadata : cliCatalog)
    );
    await waitFor(() => expect(gets).toBe(1));
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    await waitFor(() =>
        expect(
            screen.getByRole('button', { name: 'ai_domain_layout.generate' })
        ).toBeEnabled()
    );
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.generate' })
    );
    await waitFor(() =>
        expect(
            screen.getByRole('button', { name: 'ai_domain_layout.apply' })
        ).toBeEnabled()
    );
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.cancel' })
    );
    await act(async () => release(cliCatalog));
    expect(postCalls(f.fetch)).toHaveLength(1);
    expect(f.state.chart.tables[0].businessDomain).toBeUndefined();
    expect(f.putTable).not.toHaveBeenCalled();
});

it('waits for a newly created editor placeholder to be named before automatic inference', async () => {
    const scope: DomainLayoutScope = {
        key: 'diagram:diagram',
        managed: false,
        domains: [],
        preserveLayout: true,
        pendingTableIds: [],
    };
    const f = await defaultAutomation([], scope);
    scope.pendingTableIds = ['schools'];
    await act(async () =>
        f.state.chart.addTables([{ ...table('schools'), name: 'table_1' }])
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
    expect(postCalls(f.fetch)).toHaveLength(0);
    await act(async () =>
        f.state.chart.updateTable('schools', { name: 'schools' })
    );
    await waitFor(() => expect(postCalls(f.fetch)).toHaveLength(1), {
        timeout: 4000,
    });
    await waitFor(() =>
        expect(f.state.chart.tables[0]?.businessDomain).toBeDefined()
    );
    expect(
        JSON.parse(postCalls(f.fetch)[0][1]!.body as string).tables[0].name
    ).toBe('schools');
});

it('respects manual placement performed after a failed initial run when retrying', async () => {
    let gets = 0;
    const scope: DomainLayoutScope = {
        key: 'repo',
        managed: true,
        domains: [],
        preserveLayout: false,
        initialized: false,
        pendingTableIds: ['schools', 'edu'],
    };
    const f = await defaultAutomation([table('schools'), table('edu')], scope);
    await waitFor(() =>
        expect(f.state.chart.tables.every((t) => t.businessDomain)).toBe(true)
    );
    // Re-load a new unclassified schema; only this inference will fail.
    const originalFetch = f.fetch.getMockImplementation()!;
    f.fetch.mockImplementation((url, options) => {
        if (options?.method === 'POST' && gets++ === 0)
            return Promise.resolve({
                ok: false,
                json: async () => ({ code: 'AI_LAYOUT_FAILED' }),
            } as Response);
        return originalFetch(url, options);
    });
    await act(async () => f.state.chart.loadDiagramFromData(f.diagram));
    await screen.findByText('ai_domain_layout.incremental_failed');
    await act(async () =>
        f.state.chart.updateTable('schools', { x: 555, y: 777 })
    );
    scope.preserveLayout = true;
    scope.pendingTableIds = ['edu'];
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    fireEvent.click(
        await screen.findByRole('button', {
            name: 'ai_domain_layout.incremental_retry',
        })
    );
    await screen.findByText('ai_domain_layout.incremental_applied');
    expect(f.state.chart.tables.find((t) => t.id === 'schools')).toMatchObject({
        x: 555,
        y: 777,
    });
    expect(f.state.chart.tables.find((t) => t.id === 'edu')?.y).not.toBe(
        999999
    );
});

it('keeps an early-failure retry limited to pending new tables in an established map', async () => {
    let metadataCalls = 0;
    const root = {
        ...table('schools'),
        businessDomain: {
            id: 'education',
            name: 'Education',
            color: '#abcdef',
            role: 'core' as const,
            confidence: 'high' as const,
            reason: 'Schools',
            placementGroup: { id: 'school', name: 'School' },
        },
    };
    const f = await defaultAutomation(
        [table('older'), root, table('edu')],
        {
            key: 'repo',
            managed: true,
            initialized: true,
            preserveLayout: true,
            domains: [{ id: 'education', name: 'Education', color: '#abcdef' }],
            pendingTableIds: ['edu'],
        },
        {},
        () =>
            ++metadataCalls === 1
                ? { configured: false, connections: [] }
                : cliCatalog
    );
    await screen.findByText('ai_domain_layout.incremental_failed');
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    fireEvent.click(
        await screen.findByRole('button', {
            name: 'ai_domain_layout.incremental_retry',
        })
    );
    await screen.findByText('ai_domain_layout.incremental_applied');
    expect(postCalls(f.fetch)).toHaveLength(1);
    const body = JSON.parse(postCalls(f.fetch)[0][1]!.body as string);
    expect(body.targetTableIds).toEqual(['edu']);
    expect(f.state.chart.tables[0].businessDomain).toBeUndefined();
    expect(f.state.chart.tables.find((t) => t.id === 'edu')?.color).toBe(
        '#abcdef'
    );
});

it('restores Add Table history without starting another paid classification or clearing Redo', async () => {
    const scope: DomainLayoutScope = {
        key: 'diagram:diagram',
        managed: false,
        domains: [],
        preserveLayout: true,
        initialized: false,
        pendingTableIds: [],
    };
    const f = await defaultAutomation([], scope);
    scope.pendingTableIds = ['schools'];
    await act(async () => f.state.chart.addTables([table('schools')]));
    await waitFor(() =>
        expect(f.state.chart.tables[0]?.businessDomain).toBeDefined()
    );
    await waitFor(() => expect(f.state.stack.undoStack).toHaveLength(2));
    const arranged = f.state.chart.tables;
    scope.initialized = true;
    scope.pendingTableIds = [];
    await act(async () => f.state.history.undo());
    await act(async () => f.state.history.undo());
    expect(f.state.chart.tables).toHaveLength(0);
    await act(async () => f.state.history.redo());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
    expect(postCalls(f.fetch)).toHaveLength(1);
    expect(f.state.stack.redoStack).toHaveLength(1);
    await act(async () => f.state.history.redo());
    expect(f.state.chart.tables).toEqual(arranged);
    expect(postCalls(f.fetch)).toHaveLength(1);
});

it('places ready Sync tables even when an abandoned draft exists in an established map', async () => {
    const root = {
        ...table('schools'),
        businessDomain: {
            id: 'education',
            name: 'Education',
            color: '#abcdef',
            role: 'core' as const,
            confidence: 'high' as const,
            reason: 'Schools',
            placementGroup: { id: 'school', name: 'School' },
        },
    };
    const draft = { ...table('draft'), name: 'table_3' };
    const f = await defaultAutomation([root, draft, table('edu')], {
        key: 'repo',
        managed: true,
        domains: [root.businessDomain],
        initialized: true,
        preserveLayout: true,
        pendingTableIds: ['draft', 'edu'],
    });
    await waitFor(() =>
        expect(f.state.chart.tables[2].businessDomain).toBeDefined()
    );
    expect(
        JSON.parse(postCalls(f.fetch)[0][1]!.body as string).targetTableIds
    ).toEqual(['edu']);
    expect(f.state.chart.tables).toHaveLength(3);
    expect(f.state.chart.tables[1]).toEqual(draft);
});

it('visibly defers full bootstrap for a draft and resumes when that draft is deleted', async () => {
    const f = await defaultAutomation(
        [table('schools'), { ...table('draft'), name: 'table_2' }],
        {
            key: 'repo',
            managed: true,
            domains: [],
            initialized: false,
            preserveLayout: false,
            pendingTableIds: ['schools', 'draft'],
        }
    );
    await screen.findByText('ai_domain_layout.draft_pending');
    expect(postCalls(f.fetch)).toHaveLength(0);
    await act(async () => f.state.chart.removeTable('draft'));
    await waitFor(
        () => expect(f.state.chart.tables[0]?.businessDomain).toBeDefined(),
        { timeout: 4000 }
    );
    expect(postCalls(f.fetch)).toHaveLength(1);
    expect(f.state.chart.tables).toHaveLength(1);
});
