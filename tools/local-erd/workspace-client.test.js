import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { sqliteWorkspaceFixture } from '../../src/test/sqlite-workspace-fixture.js';
let fixture, calls;
const diagram = {
    id: 'debut-main',
    name: 'main',
    databaseType: 'postgresql',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    tables: [
        {
            id: 'users',
            name: 'users',
            x: 100,
            y: 20,
            color: 'red',
            fields: [],
            indexes: [],
        },
    ],
    notes: [],
    areas: [],
};
async function client() {
    vi.resetModules();
    delete globalThis[Symbol.for('keeperd.workspace-client')];
    return import('./workspace-client.js');
}

it('continues saving after all tables in a partial restore have been removed', async () => {
    const api = await client();
    await api.readWorkspace();
    await api.writeWorkspace('applyTableLayout', {
        id: diagram.id,
        package: {
            format: 'keeperd-table-layout',
            version: 1,
            repository: { url: 'https://github.com/example/backend' },
            layout: {
                tables: [
                    {
                        schema: null,
                        name: 'users',
                        x: 500,
                        y: 20,
                        color: 'green',
                        width: null,
                        expanded: null,
                        order: null,
                    },
                ],
            },
        },
    });
    const backupId = fixture.store
        .view()
        .backups.find((b) => b.kind === 'layout-partial').id;
    await api.writeWorkspace('deleteTable', { id: 'users' });
    const before = fixture.store.view();
    await expect(
        api.writeWorkspace('restoreTableLayout', { id: diagram.id, backupId })
    ).resolves.toBeUndefined();
    expect(fixture.store.view()).toEqual(before);
    await expect(
        api.writeWorkspace('updateConfig', { selectedTab: 'tables' })
    ).resolves.toBeUndefined();
    expect((await api.readWorkspace()).config.selectedTab).toBe('tables');
    expect(fixture.store.view().diagrams[0].tables).toEqual([]);
});
beforeEach(() => {
    fixture = sqliteWorkspaceFixture();
    fixture.store.syncSnapshots({
        snapshots: [
            {
                diagram,
                revision: '1',
                repositoryUrl: 'https://github.com/example/backend',
            },
        ],
    });
    calls = [];
    localStorage.clear();
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url, options = {}) => {
            calls.push({ url, options });
            try {
                const input = options.body && JSON.parse(options.body);
                const value = input
                    ? input.action === 'migrate'
                        ? fixture.store.migrate(input.params)
                        : fixture.store.mutate(input)
                    : fixture.store.view();
                return {
                    ok: true,
                    status: 200,
                    json: async () => JSON.parse(JSON.stringify(value)),
                };
            } catch (error) {
                return {
                    ok: false,
                    status: error.status ?? 500,
                    json: async () => ({
                        code: error.code,
                        error: error.message,
                    }),
                };
            }
        })
    );
});
afterEach(() => {
    fixture.close();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete globalThis[Symbol.for('keeperd.workspace-client')];
});

function scopedServer() {
    fetch.mockImplementation(async (url, options = {}) => {
        calls.push({ url, options });
        const input = options.body && JSON.parse(options.body);
        const raw = new URL(url, 'http://localhost').searchParams.get(
            'selection'
        );
        try {
            const value = input
                ? fixture.store.mutate(input)
                : fixture.store.view(raw ? JSON.parse(raw) : undefined);
            return {
                ok: true,
                json: async () => JSON.parse(JSON.stringify(value)),
            };
        } catch (error) {
            return {
                ok: false,
                json: async () => ({ code: error.code, error: error.message }),
            };
        }
    });
}

it('uses scoped reads and receipts, invalidates caches after saves and clones only the requested value', async () => {
    scopedServer();
    const api = await client();
    const storage = (
        await import('../../src/context/storage-context/server-storage')
    ).createServerStorage();
    await storage.getConfig();
    const metadata = await storage.listDiagrams();
    expect(metadata[0].tables).toBeUndefined();
    const loaded = await storage.getDiagram(diagram.id, {
        includeTables: true,
        includeRelationships: true,
        includeDependencies: true,
        includeAreas: true,
        includeCustomTypes: true,
        includeNotes: true,
    });
    const before = calls.length;
    loaded.tables[0].x = -1;
    expect(
        (await storage.getTable({ diagramId: diagram.id, id: 'users' })).x
    ).toBe(100);
    expect(calls).toHaveLength(before);
    await storage.updateTable({ id: 'users', attributes: { x: 450 } });
    expect(JSON.parse(calls.at(-1).options.body).response).toBe('ack-v1');
    expect(
        (await storage.getTable({ diagramId: diagram.id, id: 'users' })).x
    ).toBe(450);
    expect(
        calls
            .filter((c) => !c.options.body)
            .every((c) => c.url.includes('selection='))
    ).toBe(true);
    expect((await api.readWorkspace()).diagrams).toHaveLength(1);
    expect(calls.at(-1).url).toBe('/api/workspace');
});

it('finishes an in-flight scoped read before a queued write and keeps revision conflicts fatal', async () => {
    scopedServer();
    const api = await client();
    await api.readWorkspace({ selection: { kind: 'config' } });
    const serve = fetch.getMockImplementation();
    let release, started;
    const ready = new Promise((resolve) => {
        started = resolve;
    });
    const gate = new Promise((resolve) => {
        release = resolve;
    });
    fetch.mockImplementationOnce(async (...args) => {
        const response = await serve(...args);
        started();
        await gate;
        return response;
    });
    const reading = api.readWorkspace({
        selection: {
            kind: 'collection',
            diagramId: diagram.id,
            collection: 'tables',
        },
    });
    await ready;
    const writing = api.writeWorkspace('updateTable', {
        id: 'users',
        attributes: { x: 700 },
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(calls.filter((c) => c.options.body)).toHaveLength(0);
    release();
    expect((await reading)[0].x).toBe(100);
    await writing;
    expect(
        (
            await api.readWorkspace({
                selection: {
                    kind: 'collection',
                    diagramId: diagram.id,
                    collection: 'tables',
                },
            })
        )[0].x
    ).toBe(700);
    fixture.store.mutate({
        revision: fixture.store.view().revision,
        action: 'updateConfig',
        params: { selectedTab: 'notes' },
    });
    await expect(
        api.readWorkspace({ refresh: true, selection: { kind: 'config' } })
    ).rejects.toThrow('새로고침');
    await expect(api.writeWorkspace('updateConfig', {})).rejects.toThrow(
        '추가 저장을 중지'
    );
});

it('explicitly retries failed server-storage batches in order, including later Undo, without resetting the revision', async () => {
    scopedServer();
    const api = await client();
    const storage = (
        await import('../../src/context/storage-context/server-storage')
    ).createServerStorage();
    await api.readWorkspace();
    const serve = fetch.getMockImplementation();
    fetch.mockImplementationOnce(async () => ({
        ok: false,
        json: async () => ({ error: 'temporary disk failure' }),
    }));
    await expect(
        storage.putTable({
            diagramId: diagram.id,
            table: { ...diagram.tables[0], x: 900 },
        })
    ).rejects.toThrow('temporary disk failure');
    const revision = fixture.store.view().revision;
    await expect(
        storage.putTable({ diagramId: diagram.id, table: diagram.tables[0] })
    ).rejects.toThrow('추가 저장을 중지');
    fetch.mockImplementation(serve);
    await storage.retryFailedWrites();
    expect(fixture.store.view().diagrams[0].tables[0].x).toBe(100);
    const replays = calls.filter((c) => c.options.body);
    expect(replays).toHaveLength(2);
    expect(JSON.parse(replays[0].options.body).revision).toBe(revision);
    expect(JSON.parse(replays[1].options.body).revision).toBe(revision + 1);
    await storage.updateTable({ id: 'users', attributes: { x: 450 } });
    expect(
        (await storage.getTable({ diagramId: diagram.id, id: 'users' })).x
    ).toBe(450);
});

it('persists an already-classified new table and consumes pending through real server-storage recovery', async () => {
    const repository = 'https://github.com/example/backend';
    fixture.store.mutate({
        revision: fixture.store.view().revision,
        action: 'updateConfig',
        params: {
            domainLayouts: { [repository]: { autoArrange: true } },
        },
    });
    fixture.store.mutate({
        revision: fixture.store.view().revision,
        action: 'updateTable',
        params: { id: 'users', attributes: { x: diagram.tables[0].x + 1 } },
    });
    const fresh = { ...diagram.tables[0], id: 'fresh', name: 'new_accounts' };
    fixture.store.syncSnapshots({
        snapshots: [
            {
                diagram: { ...diagram, tables: [...diagram.tables, fresh] },
                revision: '2',
                repositoryUrl: repository,
            },
        ],
    });
    const scope = () =>
        fixture.store.view({ kind: 'business-domains', diagramId: diagram.id })
            .value;
    expect(scope().pendingTableIds).toEqual(['fresh']);
    const existing = structuredClone(
        fixture.store.view().diagrams[0].tables.find((t) => t.id === 'users')
    );
    scopedServer();
    const api = await client();
    const storage = (
        await import('../../src/context/storage-context/server-storage')
    ).createServerStorage();
    await api.readWorkspace();
    fetch.mockImplementationOnce(async () => ({
        ok: false,
        json: async () => ({ error: 'disk full' }),
    }));
    const placed = {
        ...fresh,
        x: 500,
        businessDomain: {
            id: 'identity',
            name: 'Identity',
            color: '#123456',
            role: 'core',
            confidence: 'high',
            reason: 'Accounts',
        },
    };
    await expect(
        storage.putTable({ diagramId: diagram.id, table: placed })
    ).rejects.toThrow('disk full');
    expect(scope().pendingTableIds).toEqual(['fresh']);
    await storage.retryFailedWrites();
    expect(scope().pendingTableIds).toEqual([]);
    expect(
        fixture.store.view().diagrams[0].tables.find((t) => t.id === 'fresh')
    ).toEqual(placed);
    expect(
        fixture.store.view().diagrams[0].tables.find((t) => t.id === 'users')
    ).toEqual(existing);
});

it.each(['another writer', 'lost acknowledgement'])(
    'never rebases a failed batch over %s during explicit recovery',
    async (scenario) => {
        scopedServer();
        const api = await client();
        await api.readWorkspace();
        const serve = fetch.getMockImplementation();
        fetch.mockImplementationOnce(async (url, options) => {
            if (scenario === 'lost acknowledgement') await serve(url, options);
            throw new Error('connection lost');
        });
        await expect(
            api.writeWorkspace('updateTable', {
                id: 'users',
                attributes: { x: 800 },
            })
        ).rejects.toThrow('connection lost');
        if (scenario === 'another writer')
            fixture.store.mutate({
                revision: fixture.store.view().revision,
                action: 'updateTable',
                params: { id: 'users', attributes: { x: 300 } },
            });
        const before = fixture.store.view();
        await expect(api.retryWorkspaceWrites()).rejects.toThrow();
        expect(fixture.store.view()).toEqual(before);
        await expect(api.writeWorkspace('updateConfig', {})).rejects.toThrow(
            '추가 저장을 중지'
        );
    }
);

async function seedLegacy(original, extra = {}) {
    const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('ChartDB', 15);
        request.onupgradeneeded = () => {
            for (const name of [
                'diagrams',
                'db_tables',
                'db_relationships',
                'db_dependencies',
                'areas',
                'db_custom_types',
                'notes',
                'repository_layouts',
                'config',
            ])
                request.result.createObjectStore(name, { keyPath: 'id' });
            request.result.createObjectStore('diagram_filters', {
                keyPath: 'diagramId',
            });
            request.result.createObjectStore('local_erd_backups', {
                keyPath: 'key',
            });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    const tx = db.transaction([...db.objectStoreNames], 'readwrite');
    const root = { ...original };
    for (const [store, collection] of Object.entries({
        db_tables: 'tables',
        db_relationships: 'relationships',
        db_dependencies: 'dependencies',
        areas: 'areas',
        db_custom_types: 'customTypes',
        notes: 'notes',
    })) {
        for (const row of original[collection] ?? [])
            tx.objectStore(store).put({ ...row, diagramId: original.id });
        delete root[collection];
    }
    tx.objectStore('diagrams').put(root);
    for (const [store, rows] of Object.entries(extra))
        for (const row of rows) tx.objectStore(store).put(row);
    await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
    });
    db.close();
}
it('silently upgrades separate browsers into one latest ERD and preserves both browser originals', async () => {
    const listener = vi.fn();
    window.addEventListener('keeperd:storage-notice', listener);
    const newer = new IDBFactory(),
        older = new IDBFactory();
    try {
        vi.stubGlobal('indexedDB', newer);
        const latest = {
            ...diagram,
            updatedAt: '2026-01-03T00:00:00.000Z',
            tables: [{ ...diagram.tables[0], x: 900 }],
        };
        await seedLegacy(latest, {
            config: [{ id: 1, defaultDiagramId: diagram.id }],
            diagram_filters: [{ diagramId: diagram.id, tableIds: ['users'] }],
            repository_layouts: [
                {
                    version: 2,
                    id: 'https://github.com/example/backend',
                    tables: {
                        '["","users"]': { x: 900, y: 20 },
                        '["","missing"]': { x: 456, y: 20 },
                    },
                    areas: [],
                    notes: [],
                },
            ],
            local_erd_backups: [
                {
                    key: 'debut-layout-backup:debut-main',
                    diagramId: diagram.id,
                    value: JSON.stringify(diagram),
                },
            ],
        });
        let api = await client();
        let state = await api.readWorkspace();
        expect(state.diagrams[0].tables[0].x).toBe(900);
        expect(state.layouts[0].tables['["","missing"]'].x).toBe(456);
        expect(state.filters[diagram.id].tableIds).toEqual(['users']);
        vi.stubGlobal('indexedDB', older);
        await seedLegacy({
            ...diagram,
            updatedAt: '2026-01-02T00:00:00.000Z',
            tables: [{ ...diagram.tables[0], x: 300 }],
        });
        api = await client();
        state = await api.readWorkspace();
        expect(state.diagrams).toHaveLength(1);
        expect(state.diagrams[0].tables[0].x).toBe(900);
        expect(listener).not.toHaveBeenCalled();
        const before = fixture.store.view().revision;
        vi.stubGlobal('indexedDB', newer);
        api = await client();
        expect((await api.readWorkspace()).diagrams[0].tables[0].x).toBe(900);
        expect(fixture.store.view().revision).toBe(before);
        const { readLegacyWorkspace } = await import('./browser-migration.js');
        expect((await readLegacyWorkspace()).diagrams[0].tables[0].x).toBe(900);
        vi.stubGlobal('indexedDB', older);
        expect((await readLegacyWorkspace()).diagrams[0].tables[0].x).toBe(300);
    } finally {
        window.removeEventListener('keeperd:storage-notice', listener);
    }
});
it('retries a failed migration on reload without marking partial imports complete', async () => {
    await seedLegacy({
        ...diagram,
        tables: [{ ...diagram.tables[0], x: 666 }],
    });
    fixture.store.db.exec(
        "CREATE TRIGGER fail_migration BEFORE INSERT ON diagrams BEGIN SELECT RAISE(FAIL,'disk full'); END"
    );
    let api = await client();
    expect((await api.readWorkspace()).diagrams[0].tables[0].x).toBe(100);
    expect(
        fixture.store.db.prepare('SELECT count(*) AS count FROM imports').get()
            .count
    ).toBe(0);
    fixture.store.db.exec('DROP TRIGGER fail_migration');
    api = await client();
    expect((await api.readWorkspace()).diagrams[0].tables[0].x).toBe(666);
});
it('batches consecutive edits atomically and exposes the persisted data to a fresh browser', async () => {
    const first = await client();
    await first.readWorkspace();
    const before = fixture.store.view().revision;
    await Promise.all([
        first.writeWorkspace('updateTable', {
            id: 'users',
            attributes: { x: 700 },
        }),
        first.writeWorkspace('addNote', {
            diagramId: 'debut-main',
            note: { id: 'note', content: 'saved', x: 1, y: 2 },
        }),
    ]);
    expect(fixture.store.view().revision).toBe(before + 1);
    expect(calls.filter((call) => call.options.method === 'POST')).toHaveLength(
        1
    );
    vi.stubGlobal('indexedDB', new IDBFactory());
    const second = await client();
    const state = await second.readWorkspace();
    expect(state.diagrams[0].tables[0].x).toBe(700);
    expect(state.diagrams[0].notes[0].content).toBe('saved');
});
it('retains existing ERDs and saves while IndexedDB and localStorage are unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);
    vi.stubGlobal('localStorage', {
        get length() {
            throw new Error('blocked');
        },
    });
    const api = await client();
    expect((await api.readWorkspace()).diagrams).toHaveLength(1);
    await api.writeWorkspace('updateTable', {
        id: 'users',
        attributes: { x: 400 },
    });
    expect(fixture.store.view().diagrams[0].tables[0].x).toBe(400);
});
it('migrates read-only browser data once without upgrading or removing the originals', async () => {
    const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('ChartDB', 14);
        req.onupgradeneeded = () => {
            req.result.createObjectStore('diagrams', { keyPath: 'id' });
            req.result.createObjectStore('db_tables', { keyPath: 'id' });
            req.result.createObjectStore('repository_layouts', {
                keyPath: 'id',
            });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
    const tx = db.transaction(
        ['diagrams', 'db_tables', 'repository_layouts'],
        'readwrite'
    );
    tx.objectStore('diagrams').put({ ...diagram, tables: undefined });
    tx.objectStore('db_tables').put({
        ...diagram.tables[0],
        diagramId: diagram.id,
        x: 333,
    });
    tx.objectStore('repository_layouts').put({ id: 'legacy-repo', version: 1 });
    await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
    });
    db.close();
    localStorage.setItem(
        'debut-erd-backup:debut-main',
        JSON.stringify(diagram)
    );
    localStorage.setItem(
        'debut-repo-layout-migration:debut-main',
        JSON.stringify({
            ...diagram,
            tables: [{ ...diagram.tables[0], x: 999 }],
        })
    );
    localStorage.setItem('debut-erd-revision:debut-main', 'v2:old');
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
        throw new DOMException('Full', 'QuotaExceededError');
    });
    const first = await client();
    expect((await first.readWorkspace()).diagrams[0].tables[0].x).toBe(999);
    const second = await client();
    expect((await second.readWorkspace()).diagrams).toHaveLength(1);
    expect((await indexedDB.databases())[0].version).toBe(14);
    expect(localStorage.getItem('debut-erd-backup:debut-main')).toBeTruthy();
    const migration = calls.find(
        (call) => JSON.parse(call.options.body ?? '{}').action === 'migrate'
    );
    expect(
        JSON.parse(migration.options.body).params.sourceRevisions['debut-main']
    ).toBe('v2:old');
});
it('rejects an old browser revision and stops subsequent writes without overwriting the winner', async () => {
    const first = await client();
    await first.readWorkspace();
    const second = await client();
    await second.readWorkspace();
    await first.writeWorkspace('updateTable', {
        id: 'users',
        attributes: { x: 777 },
    });
    await expect(
        second.writeWorkspace('updateTable', {
            id: 'users',
            attributes: { x: 2 },
        })
    ).rejects.toThrow('다른 탭');
    await expect(
        second.writeWorkspace('updateTable', {
            id: 'users',
            attributes: { x: 3 },
        })
    ).rejects.toThrow('추가 저장');
    expect(fixture.store.view().diagrams[0].tables[0].x).toBe(777);
});
it('rolls back every edit in a failed batch and reports unsaved changes', async () => {
    const api = await client();
    await api.readWorkspace();
    const before = fixture.store.view();
    const listener = vi.fn();
    window.addEventListener('keeperd:storage-notice', listener);
    try {
        const results = await Promise.allSettled([
            api.writeWorkspace('updateTable', {
                id: 'users',
                attributes: { x: 123 },
            }),
            api.writeWorkspace('updateTable', {
                id: 'missing',
                attributes: { x: 9 },
            }),
        ]);
        expect(results.every((item) => item.status === 'rejected')).toBe(true);
        expect(fixture.store.view()).toEqual(before);
        expect(listener).toHaveBeenCalled();
    } finally {
        window.removeEventListener('keeperd:storage-notice', listener);
    }
});
it('maps every editor collection and revives dates through the server storage adapter', async () => {
    await client();
    const { createServerStorage } =
        await import('../../src/context/storage-context/server-storage.ts');
    const storage = createServerStorage();
    expect(
        (await storage.getDiagram('debut-main', { includeTables: true }))
            .createdAt
    ).toBeInstanceOf(Date);
    for (const [type, key] of Object.entries({
        Table: 'table',
        Relationship: 'relationship',
        Dependency: 'dependency',
        Area: 'area',
        CustomType: 'customType',
        Note: 'note',
    })) {
        const id = `new-${type}`;
        await storage[`add${type}`]({
            diagramId: 'debut-main',
            [key]: { id, name: id, fields: [], indexes: [] },
        });
        expect(
            (await storage[`get${type}`]({ diagramId: 'debut-main', id })).id
        ).toBe(id);
        await storage[`update${type}`]({ id, attributes: { name: 'updated' } });
        expect(
            (await storage[`get${type}`]({ diagramId: 'debut-main', id })).name
        ).toBe('updated');
        await storage[`delete${type}`]({ diagramId: 'debut-main', id });
        expect(
            await storage[`get${type}`]({ diagramId: 'debut-main', id })
        ).toBeUndefined();
    }
});

it('refreshes repository domains from a scoped read even when migration cached a full workspace', async () => {
    const api = await client();
    await api.readWorkspace();
    const summary = {
        id: 'identity',
        name: 'Identity',
        color: '#6366f1',
        role: 'core',
        confidence: 'high',
        reason: 'Accounts',
    };
    await api.writeWorkspace('putTable', {
        diagramId: diagram.id,
        table: { ...diagram.tables[0], businessDomain: summary },
    });
    await api.readWorkspace();
    const original = fetch.getMockImplementation();
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url, options = {}) => {
            const scope = new URL(url, 'http://localhost').searchParams.get(
                'selection'
            );
            if (
                !options.body &&
                scope &&
                JSON.parse(scope).kind === 'business-domains'
            ) {
                const value = fixture.store.view(JSON.parse(scope));
                return {
                    ok: true,
                    status: 200,
                    json: async () => structuredClone(value),
                };
            }
            return original(url, options);
        })
    );
    const { createServerStorage } =
        await import('../../src/context/storage-context/server-storage.ts');
    const scope = await createServerStorage().getDomainLayoutScope(diagram.id);
    expect(scope).toEqual({
        key: 'https://github.com/example/backend',
        managed: true,
        preserveLayout: true,
        initialized: true,
        domains: [{ id: 'identity', name: 'Identity', color: '#6366f1' }],
        pendingTableIds: [],
    });
    expect(
        fetch.mock.calls.some(([url]) =>
            String(url).includes('business-domains')
        )
    ).toBe(true);
});

it('preserves generated-layout provenance through the actual server storage adapter', async () => {
    scopedServer();
    await client();
    const { createServerStorage } =
        await import('../../src/context/storage-context/server-storage.ts');
    const storage = createServerStorage();
    const generated = {
        ...diagram,
        id: 'fresh-schema',
        tables: [{ ...diagram.tables[0], id: 'fresh-users' }],
        relationships: [],
    };
    await storage.addDiagram({ diagram: generated, generatedLayout: true });
    const scope = await storage.getDomainLayoutScope(generated.id);
    expect(scope).toMatchObject({
        managed: false,
        preserveLayout: false,
        initialized: false,
        pendingTableIds: ['fresh-users'],
    });
});
