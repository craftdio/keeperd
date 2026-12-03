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
    respond?: (body: Record<string, unknown>) => unknown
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
                : { configured: true, model: 'test' },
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
    const body = JSON.parse(f.fetch.mock.calls[0][1]!.body as string);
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
    expect(f.fetch).toHaveBeenCalledTimes(1);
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
    fireEvent.click(
        screen.getByRole('button', {
            name: 'ai_domain_layout.save_preferences',
        })
    );
    await screen.findByText('ai_domain_layout.preferences_saved');
    expect(updateConfig.mock.calls[0][0]).toMatchObject({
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
    await waitFor(() => expect(f.fetch).toHaveBeenCalledTimes(1));
    const signal = f.fetch.mock.calls[0][1]!.signal!;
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
    expect(f.fetch).not.toHaveBeenCalled();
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
        JSON.parse(f.fetch.mock.calls[0][1]!.body as string).targetTableIds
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
    await waitFor(() => expect(f.fetch).toHaveBeenCalledTimes(1));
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
    await waitFor(() => expect(f.fetch).toHaveBeenCalledTimes(1));
    const signal = f.fetch.mock.calls[0][1]!.signal!;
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
