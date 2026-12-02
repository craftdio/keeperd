import type * as XYFlow from '@xyflow/react';
import React from 'react';
import {
    act,
    fireEvent,
    render,
    screen,
    waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DomainLayoutButton } from './domain-layout-button';
import type { DBTable } from '@/lib/domain/db-table';
import type { ChartDBContext } from '@/context/chartdb-context/chartdb-context';
import { domainLayoutFingerprint } from '@/lib/domain-layout';
import type * as DomainLayout from '@/lib/domain-layout';

const mocks = vi.hoisted(() => ({
    chart: {} as ChartDBContext,
    fitView: vi.fn(),
    update: vi.fn(),
    failLayoutOnce: false,
    layoutGate: undefined as Promise<void> | undefined,
}));
vi.mock('@/hooks/use-chartdb', () => ({ useChartDB: () => mocks.chart }));
vi.mock('@/lib/domain-layout', async (importOriginal) => {
    const actual = await importOriginal<typeof DomainLayout>();
    return {
        ...actual,
        domainLayoutFingerprint: vi.fn(actual.domainLayoutFingerprint),
    };
});
vi.mock('@xyflow/react', async (importOriginal) => ({
    ...(await importOriginal<typeof XYFlow>()),
    useReactFlow: () => ({ fitView: mocks.fitView }),
}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, args?: { name?: string }) =>
            args?.name ? `${key}:${args.name}` : key,
        i18n: { language: 'en' },
    }),
}));

const tables = (): DBTable[] =>
    ['users', 'user_highschool_educations', 'education_levels'].map((name) => ({
        id: name,
        name,
        schema: 'public',
        x: 0,
        y: 0,
        color: '#000000',
        fields: [],
        indexes: [],
        isView: false,
        createdAt: 0,
    }));
const plan = () => ({
    model: 'test',
    domains: [
        { id: 'identity', name: 'Identity' },
        { id: 'school', name: 'School' },
    ],
    assignments: [
        {
            tableId: 'users',
            domainId: 'identity',
            role: 'core',
            confidence: 'high',
            reason: 'Account lifecycle',
        },
        {
            tableId: 'user_highschool_educations',
            domainId: 'school',
            role: 'association',
            confidence: 'low',
            reason: 'School education record',
        },
        {
            tableId: 'education_levels',
            domainId: 'school',
            role: 'taxonomy',
            confidence: 'high',
            reason: 'Reusable education classification',
        },
    ],
});
const response = (body: unknown, ok = true) =>
    ({ ok, json: async () => body }) as Response;
const api = (result: Response | Promise<Response> = response(plan())) =>
    vi
        .fn()
        .mockResolvedValueOnce(
            response({ configured: true, model: 'gpt-6.1-sol' })
        )
        .mockImplementationOnce(() => result);
const open = async () => {
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    await waitFor(() =>
        expect(
            screen.getByRole('button', { name: 'ai_domain_layout.generate' })
        ).toBeEnabled()
    );
};
const generate = async () => {
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.generate' })
    );
    await screen.findByText('School education record');
    await waitFor(() =>
        expect(
            screen.getByRole('button', { name: 'ai_domain_layout.apply' })
        ).toBeEnabled()
    );
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.failLayoutOnce = false;
    mocks.layoutGate = undefined;
    mocks.update.mockResolvedValue(undefined);
    mocks.chart = {
        tables: tables(),
        relationships: [],
        areas: [],
        notes: [],
        diagramId: 'one',
        readonly: false,
        updateTablesState: mocks.update,
        events: { useSubscription: vi.fn() },
    } as unknown as ChartDBContext;
});
afterEach(() => vi.unstubAllGlobals());

const catalog = () => [
    {
        id: 'openai-api',
        label: 'OpenAI API',
        kind: 'api',
        status: 'ready',
        source: 'provider',
        models: ['gpt-6.1-sol', 'gpt-6-luna'].map((id) => ({ id, name: id })),
    },
    {
        id: 'gemini-api',
        label: 'Gemini API',
        kind: 'api',
        status: 'ready',
        source: 'provider',
        models: [{ id: 'gemini-flash', name: 'Gemini Flash' }],
    },
    {
        id: 'anthropic-api',
        label: 'Anthropic API',
        kind: 'api',
        status: 'ready',
        source: 'provider',
        models: [{ id: 'claude-haiku', name: 'Claude Haiku' }],
    },
];

it('selects a connection before listing its models and uses Luna Decisions for context by default', async () => {
    const fetch = vi
        .fn()
        .mockResolvedValueOnce(
            response({
                configured: true,
                model: 'gpt-6.1-sol',
                connections: catalog(),
            })
        )
        .mockResolvedValueOnce(response(plan()));
    vi.stubGlobal('fetch', fetch);
    render(<DomainLayoutButton />);
    await open();
    const picker = screen.getByLabelText(
        'ai_domain_layout.model_choice · ai_domain_layout.model_label'
    );
    expect(
        [...picker.querySelectorAll('option')].map((option) => option.value)
    ).not.toContain('gemini-flash');
    fireEvent.change(
        screen.getByLabelText(
            'ai_domain_layout.model_choice · ai_domain_layout.connection_choice'
        ),
        { target: { value: 'gemini-api' } }
    );
    expect(picker).toHaveValue('gemini-flash');
    expect(
        [...picker.querySelectorAll('option')].map((option) => option.value)
    ).toEqual(['', 'gemini-flash']);
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText('ai_domain_layout.guidance'), {
        target: { value: 'School context' },
    });
    await generate();
    const body = JSON.parse(fetch.mock.calls[1][1].body);
    expect(body).toMatchObject({
        connection: 'gemini-api',
        model: 'gemini-flash',
        contextCheck: { connection: 'openai-api', model: 'gpt-6-luna' },
    });
});

it('lets the user override the context-check connection without switching the full classification model', async () => {
    const fetch = vi
        .fn()
        .mockResolvedValueOnce(
            response({
                configured: true,
                model: 'gpt-6.1-sol',
                connections: catalog(),
            })
        )
        .mockResolvedValueOnce(response(plan()));
    vi.stubGlobal('fetch', fetch);
    render(<DomainLayoutButton />);
    await open();
    fireEvent.change(
        screen.getByLabelText(
            'ai_domain_layout.context_model · ai_domain_layout.connection_choice'
        ),
        {
            target: { value: 'anthropic-api' },
        }
    );
    fireEvent.change(screen.getByLabelText('ai_domain_layout.guidance'), {
        target: { value: 'School context' },
    });
    await generate();
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({
        connection: 'openai-api',
        model: 'gpt-6.1-sol',
        contextCheck: { connection: 'anthropic-api', model: 'claude-haiku' },
    });
});

it('keeps generation disabled when the preferred model is missing until an available model is chosen', async () => {
    const connections = [
        { ...catalog()[1], models: [{ id: 'gemini-pro', name: 'Gemini Pro' }] },
    ];
    vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
            response({
                configured: true,
                model: 'gpt-6.1-sol',
                connections,
            })
        )
    );
    render(<DomainLayoutButton />);
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    expect(
        await screen.findAllByText('ai_domain_layout.choose_available_model')
    ).not.toHaveLength(0);
    expect(
        screen.getByRole('button', { name: 'ai_domain_layout.generate' })
    ).toBeDisabled();
    fireEvent.change(
        screen.getByLabelText(
            'ai_domain_layout.model_choice · ai_domain_layout.connection_choice'
        ),
        {
            target: { value: 'gemini-api' },
        }
    );
    expect(
        screen.getByRole('button', { name: 'ai_domain_layout.generate' })
    ).toBeEnabled();
    expect(fetch).toHaveBeenCalledTimes(1);
});

it('explains when irrelevant context was omitted while preserving a usable preview', async () => {
    vi.stubGlobal(
        'fetch',
        api(response({ ...plan(), guidanceStatus: 'ignored' }))
    );
    render(<DomainLayoutButton />);
    await open();
    fireEvent.change(
        screen.getByRole('textbox', { name: 'ai_domain_layout.guidance' }),
        { target: { value: 'What should I eat?' } }
    );
    await generate();
    expect(
        screen.getByText('ai_domain_layout.guidance_ignored')
    ).toBeInTheDocument();
    expect(
        screen.getByRole('button', { name: 'ai_domain_layout.apply' })
    ).toBeEnabled();
    expect(mocks.update).not.toHaveBeenCalled();
});

it('lets the user select Luna for full classification and sends that choice', async () => {
    const fetch = api();
    vi.stubGlobal('fetch', fetch);
    render(<DomainLayoutButton />);
    await open();
    expect(
        screen.getByRole('combobox', {
            name: 'ai_domain_layout.model_choice · ai_domain_layout.model_label',
        })
    ).toHaveValue('gpt-6.1-sol');
    fireEvent.change(
        screen.getByRole('combobox', {
            name: 'ai_domain_layout.model_choice · ai_domain_layout.model_label',
        }),
        { target: { value: 'gpt-6-luna' } }
    );
    await generate();
    expect(JSON.parse(fetch.mock.calls[1][1].body).model).toBe('gpt-6-luna');
});

it('serializes only when open and schema references change, while keeping stale protection', async () => {
    vi.stubGlobal('fetch', api());
    const view = render(<DomainLayoutButton />);
    view.rerender(<DomainLayoutButton />);
    mocks.chart = { ...mocks.chart, tables: tables() };
    view.rerender(<DomainLayoutButton />);
    expect(domainLayoutFingerprint).not.toHaveBeenCalled();
    await open();
    expect(domainLayoutFingerprint).toHaveBeenCalledTimes(1);
    fireEvent.change(
        screen.getByRole('textbox', { name: 'ai_domain_layout.guidance' }),
        { target: { value: 'School context' } }
    );
    await generate();
    view.rerender(<DomainLayoutButton />);
    fireEvent.change(
        screen.getByRole('textbox', { name: 'ai_domain_layout.search' }),
        { target: { value: 'user' } }
    );
    expect(domainLayoutFingerprint).toHaveBeenCalledTimes(1);
    mocks.chart = {
        ...mocks.chart,
        tables: mocks.chart.tables.map((table) => ({
            ...table,
            x: table.x + 50,
        })),
    };
    view.rerender(<DomainLayoutButton />);
    expect(domainLayoutFingerprint).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert')).toHaveTextContent('AI_LAYOUT_STALE');
    expect(
        screen.getByRole('button', { name: 'ai_domain_layout.apply' })
    ).toBeDisabled();
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.cancel' })
    );
    mocks.chart = { ...mocks.chart, tables: tables() };
    view.rerender(<DomainLayoutButton />);
    expect(domainLayoutFingerprint).toHaveBeenCalledTimes(2);
});

it('previews before applying, allows corrections, and applies one bulk history action', async () => {
    const fetch = api();
    vi.stubGlobal('fetch', fetch);
    render(<DomainLayoutButton />);
    await open();
    await generate();
    expect(mocks.update).not.toHaveBeenCalled();
    const map = screen.getByTestId('domain-layout-map');
    expect(map.querySelectorAll('[data-preview-table]')).toHaveLength(3);
    const beforeZoom = map.getAttribute('viewBox');
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.preview_zoom_in' })
    );
    expect(map.getAttribute('viewBox')).not.toBe(beforeZoom);
    fireEvent.keyDown(map, { key: 'ArrowRight' });
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.preview_fit' })
    );
    expect(map.getAttribute('viewBox')).toBe(beforeZoom);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(
        screen.getByText('ai_domain_layout.low_confidence')
    ).toBeInTheDocument();
    const request = JSON.parse(fetch.mock.calls[1][1].body);
    expect(request.tables).toHaveLength(3);
    expect(request).not.toHaveProperty('apiKey');
    fireEvent.change(
        screen.getByRole('combobox', {
            name: 'ai_domain_layout.domain_for:public.user_highschool_educations',
        }),
        { target: { value: 'identity' } }
    );
    await waitFor(() =>
        expect(
            screen.getByRole('button', { name: 'ai_domain_layout.apply' })
        ).toBeEnabled()
    );
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.apply' })
    );
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    const [update, options] = mocks.update.mock.calls[0];
    const updated = update(mocks.chart.tables) as DBTable[];
    expect(options).toEqual({ updateHistory: true });
    expect(updated[0].color).toBe(updated[1].color);
    expect(updated[2].color).toBe('#94a3b8');
    expect({ x: updated[0].x, y: updated[0].y }).not.toEqual({
        x: updated[1].x,
        y: updated[1].y,
    });
    expect(updated[0].name).toBe('users');
});

it('shows actual FK endpoints and applies exactly the edited preview coordinates', async () => {
    const value = plan();
    value.assignments[1] = {
        ...value.assignments[1],
        layoutRole: 'root',
        anchorTableId: null,
    } as (typeof value.assignments)[number];
    value.assignments[2] = {
        ...value.assignments[2],
        layoutRole: 'reference',
        anchorTableId: 'user_highschool_educations',
    } as (typeof value.assignments)[number];
    mocks.chart.tables = mocks.chart.tables.map((table) => ({
        ...table,
        fields: [
            { id: 'id', name: 'id', type: { id: 'bigint', name: 'bigint' } },
        ] as DBTable['fields'],
    }));
    mocks.chart.relationships = [
        {
            id: 'fk-education-level',
            sourceTableId: 'user_highschool_educations',
            sourceFieldId: 'id',
            targetTableId: 'education_levels',
            targetFieldId: 'id',
        },
    ] as ChartDBContext['relationships'];
    vi.stubGlobal('fetch', api(response(value)));
    render(<DomainLayoutButton />);
    await open();
    await generate();
    expect(
        screen
            .getByTestId('domain-layout-map')
            .querySelectorAll('[data-preview-relationship]')
    ).toHaveLength(1);
    const map = screen.getByTestId('domain-layout-map');
    const fitViewBox = map.getAttribute('viewBox');
    const browserShortcut = new KeyboardEvent('keydown', {
        key: '=',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
    });
    map.dispatchEvent(browserShortcut);
    expect(browserShortcut.defaultPrevented).toBe(false);
    expect(map.getAttribute('viewBox')).toBe(fitViewBox);
    fireEvent.wheel(map, { deltaY: -3, deltaMode: 1 });
    const zoomed = map.getAttribute('viewBox');
    expect(
        Number(fitViewBox!.split(' ')[2]) / Number(zoomed!.split(' ')[2])
    ).toBeGreaterThan(1.2);
    // Moving a semantic owner clears its former child's ownership hint rather
    // than leaving an invalid cross-domain anchor that crashes preparation.
    fireEvent.change(
        screen.getByRole('combobox', {
            name: 'ai_domain_layout.domain_for:public.user_highschool_educations',
        }),
        { target: { value: 'identity' } }
    );
    await waitFor(() =>
        expect(
            screen.getByRole('button', { name: 'ai_domain_layout.apply' })
        ).toBeEnabled()
    );
    expect(map.getAttribute('viewBox')).toBe(zoomed);
    const candidate = new Map(
        [
            ...screen
                .getByTestId('domain-layout-map')
                .querySelectorAll('[data-preview-table]'),
        ].map((node) => [
            node.getAttribute('data-preview-table'),
            [
                Number(node.getAttribute('data-x')),
                Number(node.getAttribute('data-y')),
            ],
        ])
    );
    expect(mocks.update).not.toHaveBeenCalled();
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.apply' })
    );
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    const updated = mocks.update.mock.calls[0][0](
        mocks.chart.tables
    ) as DBTable[];
    expect(
        new Map(updated.map((table) => [table.id, [table.x, table.y]]))
    ).toEqual(candidate);
    expect(updated[2].businessDomain?.anchorTableId).toBeNull();
});

it('rejects an oversized UTF-8 request before POST and allows retry without comments', async () => {
    const fetch = api();
    vi.stubGlobal('fetch', fetch);
    mocks.chart.tables = tables().map((table) => ({
        ...table,
        fields: Array.from({ length: 100 }, (_, i) => ({
            id: `f${i}`,
            name: `field${i}`,
            type: { id: 'text', name: 'text' },
            primaryKey: false,
            unique: false,
            nullable: true,
            createdAt: 0,
            comments: '학'.repeat(4000),
        })),
    }));
    render(<DomainLayoutButton />);
    await open();
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.generate' })
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'AI_LAYOUT_TOO_LARGE'
    );
    expect(fetch).toHaveBeenCalledTimes(1); // Only configuration, no paid POST.
    fireEvent.click(
        screen.getByRole('checkbox', {
            name: 'ai_domain_layout.include_comments',
        })
    );
    await generate();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
        JSON.parse(fetch.mock.calls[1][1].body).tables[0].fields[0]
    ).not.toHaveProperty('comments');
    expect(mocks.chart.tables[0].fields[0].comments).toHaveLength(4000);
});

it('does not apply a preview after the diagram or branch changes', async () => {
    vi.stubGlobal('fetch', api());
    const view = render(<DomainLayoutButton />);
    await open();
    await generate();
    mocks.chart = { ...mocks.chart, diagramId: 'another-branch' };
    await act(async () => view.rerender(<DomainLayoutButton />));
    expect(screen.getByRole('alert')).toHaveTextContent(
        'ai_domain_layout.errors.AI_LAYOUT_STALE'
    );
    expect(
        screen.getByRole('button', { name: 'ai_domain_layout.apply' })
    ).toBeDisabled();
    expect(mocks.update).not.toHaveBeenCalled();
});

it('discards an in-flight result when the schema changes', async () => {
    let resolve!: (res: Response) => void;
    vi.stubGlobal(
        'fetch',
        api(
            new Promise((r) => {
                resolve = r;
            })
        )
    );
    const view = render(<DomainLayoutButton />);
    await open();
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.generate' })
    );
    mocks.chart = {
        ...mocks.chart,
        tables: [...mocks.chart.tables, { ...tables()[0], id: 'new-table' }],
    };
    view.rerender(<DomainLayoutButton />);
    await act(async () => resolve(response(plan())));
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'ai_domain_layout.errors.AI_LAYOUT_STALE'
    );
    expect(
        screen.queryByRole('button', { name: 'ai_domain_layout.apply' })
    ).not.toBeInTheDocument();
});

it('cancels generation on close without changing the diagram', async () => {
    let resolve!: (res: Response) => void;
    const fetch = api(
        new Promise((r) => {
            resolve = r;
        })
    );
    vi.stubGlobal('fetch', fetch);
    render(<DomainLayoutButton />);
    await open();
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.generate' })
    );
    const signal = fetch.mock.calls[1][1].signal;
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.cancel' })
    );
    expect(signal.aborted).toBe(true);
    await act(async () => resolve(response(plan())));
    expect(mocks.update).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('reloads failed-access metadata and disables generation while keeping the actionable error', async () => {
    const fetch = api(
        response({ code: 'AI_LAYOUT_ACCOUNT_RESTRICTED' }, false)
    );
    fetch.mockResolvedValueOnce(
        response({
            configured: false,
            model: 'gpt-6.1-sol',
            connections: [
                {
                    ...catalog()[0],
                    status: 'account_restricted',
                    models: [],
                },
            ],
        })
    );
    vi.stubGlobal('fetch', fetch);
    render(<DomainLayoutButton />);
    await open();
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.generate' })
    );
    await screen.findByText(
        'ai_domain_layout.errors.AI_LAYOUT_ACCOUNT_RESTRICTED'
    );
    expect(
        screen.getByRole('button', { name: 'ai_domain_layout.generate' })
    ).toBeDisabled();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[2][0]).toBe('/api/ai/domain-layout');
});

it('shows API errors and rejects missing table classifications before Apply', async () => {
    const fetch = api(response({ code: 'AI_LAYOUT_RATE_LIMITED' }, false));
    fetch.mockResolvedValueOnce(response({ ...plan(), assignments: [] }));
    vi.stubGlobal('fetch', fetch);
    render(<DomainLayoutButton />);
    await open();
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.generate' })
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'ai_domain_layout.errors.AI_LAYOUT_RATE_LIMITED'
    );
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.generate' })
    );
    await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(
            'ai_domain_layout.errors.AI_LAYOUT_FAILED'
        )
    );
    expect(
        screen.queryByRole('button', { name: 'ai_domain_layout.apply' })
    ).not.toBeInTheDocument();
    expect(mocks.update).not.toHaveBeenCalled();
});

it('disables AI generation with no server key and hides the control in readonly mode', async () => {
    vi.stubGlobal(
        'fetch',
        vi
            .fn()
            .mockResolvedValue(response({ configured: false, model: 'test' }))
    );
    const view = render(<DomainLayoutButton />);
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.title' })
    );
    await screen.findByText('ai_domain_layout.key_required');
    expect(
        screen.getByRole('button', { name: 'ai_domain_layout.generate' })
    ).toBeDisabled();
    mocks.chart = { ...mocks.chart, readonly: true };
    view.rerender(<DomainLayoutButton />);
    expect(
        screen.queryByRole('button', { name: 'ai_domain_layout.title' })
    ).not.toBeInTheDocument();
    expect(mocks.update).not.toHaveBeenCalled();
});

vi.mock('@/lib/business-map-worker', async () => {
    const { arrangeDomainTables } = await import('@/lib/domain-layout');
    const { routingGeometry } = await import('@/lib/business-map-routing');
    return {
        arrangeBusinessMap: async (
            input: Parameters<typeof arrangeDomainTables>[0]
        ) => {
            if (mocks.layoutGate) await mocks.layoutGate;
            if (mocks.failLayoutOnce) {
                mocks.failLayoutOnce = false;
                throw new Error('AI_LAYOUT_PLACEMENT_FAILED');
            }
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

it('continues the window work session with a complete prior result and ordered adjustments', async () => {
    const fetch = api()
        .mockResolvedValueOnce(response(plan()))
        .mockResolvedValueOnce(response(plan()));
    vi.stubGlobal('fetch', fetch);
    render(<DomainLayoutButton />);
    await open();
    await generate();
    const send = async (text: string) => {
        fireEvent.change(
            screen.getByRole('textbox', {
                name: 'ai_domain_layout.studio.adjust',
            }),
            { target: { value: text } }
        );
        fireEvent.click(
            screen.getByRole('button', {
                name: 'ai_domain_layout.studio.continue',
            })
        );
        await waitFor(() =>
            expect(
                screen.getByRole('button', { name: 'ai_domain_layout.apply' })
            ).toBeEnabled()
        );
    };
    await send('Separate education ownership');
    const first = JSON.parse(fetch.mock.calls[2][1].body);
    expect(first.refinement.previousResult.assignments).toHaveLength(3);
    expect(first.refinement.instructions).toEqual([
        'Separate education ownership',
    ]);
    await send('Keep the account lifecycle separate');
    const second = JSON.parse(fetch.mock.calls[3][1].body);
    expect(second.refinement.sessionId).toBe(first.refinement.sessionId);
    expect(second.refinement.instructions).toHaveLength(2);
    expect(mocks.update).not.toHaveBeenCalled();
});

it('restores the previous candidate after refinement placement failure and does not consume the failed instruction', async () => {
    const changed = plan();
    changed.assignments[1].reason = 'Unapplied refinement';
    const fetch = api()
        .mockResolvedValueOnce(response(changed))
        .mockResolvedValueOnce(response(plan()));
    vi.stubGlobal('fetch', fetch);
    render(<DomainLayoutButton />);
    await open();
    await generate();
    const instruction = screen.getByRole('textbox', {
        name: 'ai_domain_layout.studio.adjust',
    });
    fireEvent.change(instruction, {
        target: { value: 'Keep education independent' },
    });
    mocks.failLayoutOnce = true;
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.studio.continue' })
    );
    expect(
        screen.getByRole('combobox', {
            name: 'ai_domain_layout.domain_for:public.user_highschool_educations',
        })
    ).toBeDisabled();
    await screen.findByText(
        'ai_domain_layout.errors.AI_LAYOUT_PLACEMENT_FAILED'
    );
    await waitFor(() =>
        expect(
            screen.getByRole('button', { name: 'ai_domain_layout.apply' })
        ).toBeEnabled()
    );
    expect(screen.getByText('School education record')).toBeInTheDocument();
    expect(screen.queryByText('Unapplied refinement')).not.toBeInTheDocument();
    expect(instruction).toHaveValue('Keep education independent');
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.studio.continue' })
    );
    await waitFor(() =>
        expect(
            screen.getByRole('button', { name: 'ai_domain_layout.apply' })
        ).toBeEnabled()
    );
    const body = JSON.parse(fetch.mock.calls[3][1].body);
    expect(body.refinement.instructions).toEqual([
        'Keep education independent',
    ]);
    expect(mocks.update).not.toHaveBeenCalled();
});

it('marks local placement cancelled when the diagram changes before the worker returns', async () => {
    let release!: () => void;
    mocks.layoutGate = new Promise<void>((resolve) => {
        release = resolve;
    });
    vi.stubGlobal('fetch', api());
    const view = render(<DomainLayoutButton />);
    await open();
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.generate' })
    );
    await screen.findByText('School education record');
    mocks.chart = {
        ...mocks.chart,
        tables: mocks.chart.tables.map((table, i) =>
            i ? table : { ...table, x: table.x + 50 }
        ),
    };
    view.rerender(<DomainLayoutButton />);
    await screen.findByText('ai_domain_layout.execution.stages.cancelled');
    expect(
        screen.getByRole('button', { name: 'ai_domain_layout.apply' })
    ).toBeDisabled();
    await act(async () => {
        release();
    });
    expect(mocks.update).not.toHaveBeenCalled();
});
