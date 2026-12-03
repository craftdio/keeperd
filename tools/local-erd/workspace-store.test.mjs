import { schemaReplayFingerprint } from './schema-replay.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openWorkspace } from './workspace-store.mjs';
import { tablePlacement } from './layout-package.js';
const diagram = (id = 'debut-main', x = 100) => ({
    id,
    name: id,
    databaseType: 'postgresql',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    tables: [
        {
            id: `${id}-table`,
            name: 'users',
            schema: 'public',
            x,
            y: 20,
            color: 'red',
            fields: [],
            indexes: [],
        },
    ],
    relationships: [],
    areas: [],
    notes: [],
});
function fixture(t, options) {
    const state = mkdtempSync(path.join(tmpdir(), 'keeperd-sqlite-'));
    let store = openWorkspace(state, options);
    t.after(() => {
        store.close();
        rmSync(state, { recursive: true, force: true });
    });
    return {
        get store() {
            return store;
        },
        reopen() {
            store.close();
            store = openWorkspace(state, options);
            return store;
        },
    };
}
const snapshot = (item, revision = '1') => ({
    snapshots: [
        {
            diagram: item,
            revision,
            repositoryUrl: 'https://github.com/example/backend',
        },
    ],
});

test('persists domain metadata and repository consent across schema updates, branches and SQLite reopen', (t) => {
    const f = fixture(t);
    const main = diagram();
    main.tables[0].businessDomain = {
        id: 'identity',
        name: 'Identity',
        color: '#6366f1',
        role: 'core',
        confidence: 'high',
        reason: 'Account lifecycle',
    };
    f.store.syncSnapshots(snapshot(main));
    const initial = f.store.view({
        kind: 'business-domains',
        diagramId: main.id,
    }).value;
    assert.deepEqual(initial, {
        key: 'https://github.com/example/backend',
        managed: true,
        preserveLayout: false,
        initialized: true,
        domains: [{ id: 'identity', name: 'Identity', color: '#6366f1' }],
        pendingTableIds: [],
    });
    f.store.mutate({
        revision: f.store.view().revision,
        action: 'updateConfig',
        params: {
            domainLayouts: {
                [initial.key]: {
                    model: 'gpt-6.1-sol',
                    incrementalModel: 'gpt-6-luna',
                    autoArrange: true,
                    includeComments: true,
                },
            },
        },
    });
    const incoming = diagram();
    incoming.tables.push({ ...diagram('fresh').tables[0], name: 'invoices' });
    f.store.syncSnapshots(snapshot(incoming, '2'));
    const synced = f.store.view({
        kind: 'diagram',
        diagramId: main.id,
        includes: ['tables'],
    }).value;
    assert.deepEqual(
        synced.tables[0].businessDomain,
        main.tables[0].businessDomain
    );
    assert.equal(synced.tables[1].businessDomain, undefined);
    const first = JSON.stringify(synced.tables[0]);
    const added = {
        ...synced.tables[1],
        x: 700,
        y: 20,
        color: '#0FA958',
        businessDomain: {
            id: 'billing',
            name: 'Billing',
            color: '#0FA958',
            role: 'core',
            confidence: 'high',
            reason: 'Invoices',
        },
    };
    f.store.mutate({
        revision: f.store.view().revision,
        action: 'putTable',
        params: { diagramId: main.id, table: added },
    });
    const feature = diagram('feature');
    f.store.syncSnapshots(snapshot(feature));
    const reopened = f.reopen();
    const domainScope = reopened.view({
        kind: 'business-domains',
        diagramId: feature.id,
    }).value;
    assert.deepEqual(
        domainScope.domains.map((domain) => domain.id),
        ['billing', 'identity']
    );
    assert.equal(domainScope.key, initial.key);
    assert.equal(
        JSON.stringify(
            reopened.view({
                kind: 'diagram',
                diagramId: main.id,
                includes: ['tables'],
            }).value.tables[0]
        ),
        first
    );
    assert.equal(
        reopened.view({ kind: 'config' }).value.domainLayouts[initial.key]
            .incrementalModel,
        'gpt-6-luna'
    );
    assert.equal(
        reopened.view({
            kind: 'diagram',
            diagramId: feature.id,
            includes: ['tables'],
        }).value.tables[0].businessDomain.id,
        'identity'
    );
});

test('tracks actual schema additions and never requeues an undone assignment in another branch', (t) => {
    const { store } = fixture(t);
    const main = diagram();
    const domain = {
        id: 'identity',
        name: 'Identity',
        color: '#6366f1',
        role: 'core',
        confidence: 'high',
        reason: 'Accounts',
    };
    const scope = () =>
        store.view({ kind: 'business-domains', diagramId: main.id }).value;
    store.syncSnapshots(snapshot(main));
    assert.deepEqual(scope().pendingTableIds, [main.tables[0].id]);
    const put = (table) =>
        store.mutate({
            revision: store.view().revision,
            action: 'putTable',
            params: { diagramId: main.id, table },
        });
    put({ ...main.tables[0], businessDomain: domain });
    assert.deepEqual(scope().pendingTableIds, []);
    store.mutate({
        revision: store.view().revision,
        action: 'updateConfig',
        params: {
            domainLayouts: {
                'https://github.com/example/backend': {
                    model: 'gpt-6.1-sol',
                    incrementalModel: 'gpt-6-luna',
                    autoArrange: true,
                    includeComments: true,
                },
            },
        },
    });
    put({ ...main.tables[0], businessDomain: null });
    const feature = diagram('feature');
    feature.tables.push({
        ...diagram('school').tables[0],
        name: 'schools',
        businessDomain: { ...domain, id: 'education', name: 'Education' },
    });
    store.syncSnapshots(snapshot(feature));
    store.mutate({
        revision: store.view().revision,
        action: 'putTable',
        params: { diagramId: feature.id, table: feature.tables[1] },
    });
    assert.equal(scope().domains.length, 1);
    assert.deepEqual(scope().pendingTableIds, []);
    const next = diagram();
    const invoice = { ...diagram('invoice').tables[0], name: 'invoices' };
    next.tables.push(invoice);
    store.syncSnapshots(snapshot(next, '2'));
    assert.deepEqual(scope().pendingTableIds, [invoice.id]);
    put({
        ...invoice,
        businessDomain: { ...domain, id: 'billing', name: 'Billing' },
    });
    put({ ...invoice, businessDomain: null });
    store.syncSnapshots(snapshot(next, '3'));
    assert.deepEqual(scope().pendingTableIds, []);
    const another = diagram('another');
    another.tables.push({ ...invoice, id: 'another-invoice' });
    store.syncSnapshots(snapshot(another));
    assert.deepEqual(
        store.view({ kind: 'business-domains', diagramId: another.id }).value
            .pendingTableIds,
        []
    );
    const manual = { ...diagram('manual').tables[0], name: 'manual_items' };
    const withManual = { ...next, tables: [...next.tables, manual] };
    store.syncSnapshots(snapshot(withManual, '4'));
    assert.deepEqual(scope().pendingTableIds, [manual.id]);
    store.mutate({
        revision: store.view().revision,
        action: 'updateTable',
        params: { id: manual.id, attributes: { x: 777, y: 888 } },
    });
    assert.deepEqual(scope().pendingTableIds, []);
    store.syncSnapshots(snapshot(withManual, '5'));
    assert.deepEqual(scope().pendingTableIds, []);
    const undoneSave = {
        ...diagram('undone-save').tables[0],
        name: 'undone_save',
    };
    const withUndone = {
        ...withManual,
        tables: [...withManual.tables, undoneSave],
    };
    store.syncSnapshots(snapshot(withUndone, '6'));
    assert.deepEqual(scope().pendingTableIds, [undoneSave.id]);
    put({ ...undoneSave, businessDomain: domain });
    put(undoneSave);
    store.syncSnapshots(snapshot(withUndone, '7'));
    assert.deepEqual(scope().pendingTableIds, []);
    const measured = {
        ...diagram('measured').tables[0],
        name: 'measured_new_table',
    };
    store.syncSnapshots(
        snapshot(
            { ...withUndone, tables: [...withUndone.tables, measured] },
            '8'
        )
    );
    store.mutate({
        revision: store.view().revision,
        action: 'putTable',
        params: {
            diagramId: main.id,
            table: measured,
            settleDomainPending: false,
        },
    });
    assert.deepEqual(scope().pendingTableIds, [measured.id]);
    store.mutate({
        revision: store.view().revision,
        action: 'putTable',
        params: {
            diagramId: main.id,
            table: { ...measured, order: 17, width: 320 },
            settleDomainPending: true,
        },
    });
    assert.deepEqual(scope().pendingTableIds, [measured.id]);
    // A deep-copied full-table write from an unrelated Undo is not placement.
    put({ ...measured, order: 17, width: 320 });
    assert.deepEqual(scope().pendingTableIds, [measured.id]);
    store.mutate({
        revision: store.view().revision,
        action: 'putTable',
        params: {
            diagramId: main.id,
            table: { ...measured, x: measured.x + 10 },
            settleDomainPending: true,
        },
    });
    assert.deepEqual(scope().pendingTableIds, []);
});

test('validates partial layout mutations at the SQLite boundary and rejects stale writes', (t) => {
    const { store } = fixture(t);
    store.syncSnapshots(snapshot(diagram()));
    const input = {
        format: 'keeperd-table-layout',
        version: 1,
        repository: { url: 'https://github.com/example/backend.git' },
        layout: {
            tables: [tablePlacement({ ...diagram().tables[0], x: 444 })],
        },
    };
    const before = store.view();
    const apply = (value, revision = before.revision) =>
        store.mutate({
            revision,
            action: 'applyTableLayout',
            params: { id: 'debut-main', package: value },
        });
    for (const invalid of [
        { ...input, format: 'keeperd-repository-layout' },
        { ...input, repository: { url: 'https://github.com/other/backend' } },
        { ...input, layout: { tables: [] } },
        {
            ...input,
            layout: { tables: [{ ...input.layout.tables[0], fields: [] }] },
        },
        {
            ...input,
            layout: {
                tables: [{ ...input.layout.tables[0], parentAreaKey: null }],
            },
        },
        {
            ...input,
            layout: { tables: [{ ...input.layout.tables[0], name: 'absent' }] },
        },
    ]) {
        assert.throws(
            () => apply(invalid),
            (error) => error.code === 'INVALID_WORKSPACE_INPUT'
        );
        assert.deepEqual(store.view(), before);
    }
    const after = apply(input);
    assert.equal(after.diagrams[0].tables[0].x, 444);
    assert.throws(
        () => apply(input),
        (error) => error.code === 'WORKSPACE_CONFLICT'
    );
    const backup = after.backups.find((b) => b.kind === 'layout-partial');
    assert.ok(backup);
    assert.throws(
        () =>
            store.mutate({
                revision: after.revision,
                action: 'restoreTableLayout',
                params: { id: 'debut-main', backupId: backup.id + 1 },
            }),
        (error) => error.code === 'INVALID_WORKSPACE_INPUT'
    );
    const restored = store.mutate({
        revision: after.revision,
        action: 'restoreTableLayout',
        params: { id: 'debut-main', backupId: backup.id },
    });
    assert.equal(restored.diagrams[0].tables[0].x, 100);
    assert.deepEqual(restored.backups, after.backups);
});

test('rolls back the diagram, shared layout, backup and revision together when partial saving fails', (t) => {
    const { store } = fixture(t);
    store.syncSnapshots(snapshot(diagram()));
    const before = store.view();
    store.db.exec(
        "CREATE TRIGGER layout_full BEFORE INSERT ON layouts BEGIN SELECT RAISE(FAIL,'disk full'); END"
    );
    assert.throws(
        () =>
            store.mutate({
                revision: before.revision,
                action: 'applyTableLayout',
                params: {
                    id: 'debut-main',
                    package: {
                        format: 'keeperd-table-layout',
                        version: 1,
                        repository: {
                            url: 'https://github.com/example/backend',
                        },
                        layout: {
                            tables: [
                                tablePlacement({
                                    ...diagram().tables[0],
                                    x: 999,
                                }),
                            ],
                        },
                    },
                },
            }),
        /disk full/
    );
    assert.deepEqual(store.view(), before);
});

test('skips a missing partial restore target without changing state or discarding other batched edits', (t) => {
    const { store } = fixture(t);
    store.syncSnapshots(snapshot(diagram()));
    let state = store.mutate({
        revision: store.view().revision,
        action: 'applyTableLayout',
        params: {
            id: 'debut-main',
            package: {
                format: 'keeperd-table-layout',
                version: 1,
                repository: { url: 'https://github.com/example/backend' },
                layout: {
                    tables: [
                        tablePlacement({ ...diagram().tables[0], x: 444 }),
                    ],
                },
            },
        },
    });
    const backupId = state.backups.find((b) => b.kind === 'layout-partial').id;
    state = store.mutate({
        revision: state.revision,
        action: 'deleteTable',
        params: { id: 'debut-main-table' },
    });
    const params = { id: 'debut-main', backupId };
    assert.deepEqual(
        store.mutate({
            revision: state.revision,
            action: 'restoreTableLayout',
            params,
        }),
        state
    );
    const next = store.mutate({
        revision: state.revision,
        actions: [
            { action: 'restoreTableLayout', params },
            { action: 'updateConfig', params: { selectedTab: 'tables' } },
        ],
    });
    assert.equal(next.config.selectedTab, 'tables');
    assert.equal(next.revision, state.revision + 1);
    assert.deepEqual(next.diagrams, state.diagrams);
    assert.deepEqual(next.layouts, state.layouts);
    assert.deepEqual(next.backups, state.backups);
});

test('persists full ERD data and config through a real SQLite close/reopen', (t) => {
    const f = fixture(t);
    f.store.syncSnapshots(snapshot(diagram()));
    let value = f.store.view();
    value = f.store.mutate({
        revision: value.revision,
        action: 'updateTable',
        params: { id: 'debut-main-table', attributes: { x: 900 } },
    });
    f.store.mutate({
        revision: value.revision,
        action: 'updateConfig',
        params: { defaultDiagramId: 'debut-main' },
    });
    value = f.reopen().view();
    assert.equal(value.diagrams[0].tables[0].x, 900);
    assert.equal(value.config.defaultDiagramId, 'debut-main');
});
test('rejects stale writes from another browser and retains the winning edit', (t) => {
    const { store } = fixture(t);
    store.syncSnapshots(snapshot(diagram()));
    const revision = store.view().revision;
    store.mutate({
        revision,
        action: 'updateTable',
        params: { id: 'debut-main-table', attributes: { x: 555 } },
    });
    assert.throws(
        () =>
            store.mutate({
                revision,
                action: 'updateTable',
                params: { id: 'debut-main-table', attributes: { x: 2 } },
            }),
        (error) => error.code === 'WORKSPACE_CONFLICT'
    );
    assert.equal(store.view().diagrams[0].tables[0].x, 555);
});
const dated = (x, day) => ({
    ...diagram('debut-main', x),
    updatedAt: `2026-01-${day}T00:00:00.000Z`,
});
test('automatically selects the latest browser snapshot in either arrival order, with coherent deletions and recovery backups', (t) => {
    for (const order of [
        [dated(888, '03'), dated(777, '02')],
        [dated(777, '02'), dated(888, '03')],
    ]) {
        const { store } = fixture(t);
        store.syncSnapshots(snapshot(diagram()));
        const older = order.find((d) => d.tables[0].x === 777);
        older.notes = [{ id: 'deleted-note', content: 'old' }];
        older.tables.push({ ...diagram('removed').tables[0], name: 'removed' });
        let result;
        for (const original of order)
            result = store.migrate({
                diagrams: [original],
                filters: [
                    {
                        diagramId: original.id,
                        tableIds: [original.tables[0].id],
                        label: original.tables[0].x,
                    },
                ],
            });
        assert.equal(result.diagrams.length, 1);
        assert.equal(result.diagrams[0].tables[0].x, 888);
        assert.deepEqual(result.diagrams[0].notes, []);
        assert.equal(result.filters['debut-main'].label, 888);
        assert.ok(
            result.backups.some(
                (item) => store.readBackup(item.id).tables?.[0]?.x === 777
            )
        );
        const before = store.view();
        for (const original of order) store.migrate({ diagrams: [original] });
        assert.deepEqual(store.view(), before);
        store.removeMany(['debut-main']);
        assert.equal(store.migrate({ diagrams: order }).diagrams.length, 0);
    }
});
test('latest browser filter deletions and later server filter deletions survive legacy reloads', (t) => {
    const { store } = fixture(t);
    store.syncSnapshots(snapshot(diagram()));
    const older = dated(111, '02'),
        newer = dated(222, '03');
    const filters = [{ diagramId: older.id, tableIds: [older.tables[0].id] }];
    store.migrate({ diagrams: [older], filters });
    assert.equal(
        store.migrate({ diagrams: [newer] }).filters[older.id],
        undefined
    );
    assert.equal(
        store.migrate({ diagrams: [older], filters }).filters[older.id],
        undefined
    );
    store.mutate({
        revision: store.view().revision,
        actions: [
            {
                action: 'updateDiagramFilter',
                params: { diagramId: older.id, filter: filters[0] },
            },
            { action: 'deleteDiagramFilter', params: { diagramId: older.id } },
        ],
    });
    assert.equal(
        store.migrate({ diagrams: [newer], filters }).filters[older.id],
        undefined
    );
});
test('archives the old server layout before applying an incoming shared layout', (t) => {
    const { store } = fixture(t);
    store.syncSnapshots(snapshot(diagram()));
    store.migrate({ diagrams: [dated(111, '02')] });
    const repository = 'https://github.com/example/backend';
    const next = dated(999, '03');
    const state = store.migrate({
        diagrams: [next],
        layouts: [
            {
                id: repository,
                version: 2,
                tables: { '["public","users"]': { x: 999, y: 20 } },
                areas: [],
                notes: [],
            },
        ],
    });
    assert.equal(state.diagrams[0].tables[0].x, 999);
    assert.ok(
        state.backups.some(
            (item) => store.readBackup(item.id).tables?.[0]?.x === 111
        )
    );
});
test('migration of a known old Git revision preserves the current schema even after an unknown browser imported first', (t) => {
    const { store } = fixture(t);
    store.syncSnapshots(snapshot(diagram(), 'current'));
    const older = dated(111, '02');
    older.tables.push({ ...diagram('retired').tables[0], name: 'retired' });
    store.migrate({ diagrams: [older] });
    const incoming = {
        ...older,
        name: 'Newest browser work',
        updatedAt: dated(1, '03').updatedAt,
        tables: older.tables.map((table) => ({ ...table, x: 999 })),
        notes: [{ id: 'note', content: 'keep this edit' }],
    };
    const state = store.migrate({
        diagrams: [incoming],
        sourceRevisions: { 'debut-main': 'v2:old' },
    });
    assert.deepEqual(
        state.diagrams[0].tables.map((table) => table.name),
        ['users']
    );
    assert.equal(state.diagrams[0].tables[0].x, 999);
    assert.equal(state.diagrams[0].name, incoming.name);
    assert.equal(state.diagrams[0].updatedAt, incoming.updatedAt);
    assert.equal(state.diagrams[0].notes[0].content, 'keep this edit');
    assert.ok(
        state.backups.some((item) =>
            store
                .readBackup(item.id)
                .tables?.some((table) => table.name === 'retired')
        )
    );
    const sameRevision = { ...incoming, updatedAt: dated(1, '04').updatedAt };
    assert.equal(
        store.migrate({
            diagrams: [sameRevision],
            sourceRevisions: { 'debut-main': 'v2:current' },
        }).diagrams[0].tables.length,
        2
    );
});
test('equal timestamps keep the saved ERD without duplicates and archive the other browser', (t) => {
    const { store } = fixture(t);
    store.syncSnapshots(snapshot(diagram()));
    store.migrate({ diagrams: [dated(111, '02')] });
    const state = store.migrate({ diagrams: [dated(222, '02')] });
    assert.equal(state.diagrams.length, 1);
    assert.equal(state.diagrams[0].tables[0].x, 111);
    assert.ok(
        state.backups.some(
            (item) => store.readBackup(item.id).tables?.[0]?.x === 222
        )
    );
});
test('Git schema refresh does not advance user edit time or beat a newer browser import after restart', (t) => {
    const f = fixture(t);
    f.store.syncSnapshots(snapshot(diagram()));
    f.store.migrate({ diagrams: [dated(111, '02')] });
    f.store.syncSnapshots(
        snapshot({ ...diagram(), updatedAt: '2026-12-01T00:00:00.000Z' }, '2')
    );
    assert.equal(
        f.store.view().diagrams[0].updatedAt,
        dated(111, '02').updatedAt
    );
    const state = f.reopen().migrate({ diagrams: [dated(222, '03')] });
    assert.equal(state.diagrams[0].tables[0].x, 222);
});
test('a delayed legacy browser cannot overwrite a server edit, even when replacement JSON carries an old date', (t) => {
    const { store } = fixture(t);
    store.syncSnapshots(snapshot(diagram()));
    store.migrate({ diagrams: [dated(111, '02')] });
    const state = store.mutate({
        revision: store.view().revision,
        action: 'replaceDiagram',
        params: { id: 'debut-main', diagram: dated(999, '01') },
    });
    assert.ok(
        Date.parse(state.diagrams[0].updatedAt) >
            Date.parse(dated(222, '03').updatedAt)
    );
    assert.equal(
        store.migrate({ diagrams: [dated(222, '03')] }).diagrams[0].tables[0].x,
        999
    );
});
test('shared repository positions follow edit time across branches rather than import order', (t) => {
    const { store } = fixture(t);
    store.syncSnapshots(snapshot(diagram()));
    store.syncSnapshots(snapshot(diagram('debut-feature')));
    const newest = {
        ...diagram('debut-feature', 999),
        updatedAt: dated(1, '04').updatedAt,
    };
    const older = dated(111, '02');
    const state = store.migrate({ diagrams: [newest, older] });
    assert.deepEqual(
        state.diagrams.map((d) => d.tables[0].x),
        [999, 999]
    );
    const laterBrowser = {
        ...older,
        updatedAt: dated(1, '03').updatedAt,
        tables: [{ ...older.tables[0], x: 555 }],
    };
    assert.deepEqual(
        store
            .migrate({ diagrams: [laterBrowser] })
            .diagrams.map((d) => d.tables[0].x),
        [999, 999]
    );
});
test('migrates v2 layout-only table positions, config and every collection without dropping standalone diagrams', (t) => {
    const { store } = fixture(t);
    const original = {
        ...dated(777, '02'),
        relationships: [
            {
                id: 'relationship',
                sourceTableId: 'debut-main-table',
                targetTableId: 'debut-main-table',
            },
        ],
        dependencies: [{ id: 'dependency' }],
        customTypes: [{ id: 'type', name: 'enum' }],
        areas: [{ id: 'area', name: 'group' }],
        notes: [{ id: 'note', content: 'memo' }],
    };
    const repository = 'https://github.com/example/backend';
    const layout = {
        version: 2,
        id: repository,
        tables: { '["public","only_in_another_branch"]': { x: 432, y: 1 } },
        areas: [],
        notes: [],
    };
    let state = store.migrate({
        diagrams: [original],
        layouts: [layout],
        config: { id: 1, defaultDiagramId: original.id },
        filters: [{ diagramId: original.id, tableIds: ['debut-main-table'] }],
    });
    assert.deepEqual(state.diagrams[0], original);
    assert.equal(state.config.defaultDiagramId, original.id);
    assert.equal(
        state.layouts[0].tables['["public","only_in_another_branch"]'].x,
        432
    );
    const before = store.view();
    state = store.migrate({ diagrams: [original], layouts: [layout] });
    assert.deepEqual(state, before);
});
test('syncs new schema while keeping positions, notes and cross-branch repository layout', (t) => {
    const { store } = fixture(t);
    store.syncSnapshots(snapshot(diagram()));
    let view = store.migrate({
        diagrams: [
            {
                ...diagram('debut-main', 777),
                notes: [{ id: 'note', content: 'keep', x: 1, y: 2 }],
            },
        ],
    });
    store.syncSnapshots(
        snapshot(
            {
                ...diagram(),
                tables: [
                    ...diagram().tables,
                    { ...diagram('new').tables[0], name: 'new' },
                ],
            },
            '2'
        )
    );
    view = store.view();
    assert.equal(view.diagrams[0].tables.length, 2);
    assert.equal(view.diagrams[0].tables[0].x, 777);
    assert.equal(view.diagrams[0].notes[0].content, 'keep');
    store.syncSnapshots(snapshot(diagram('debut-feature', 5)));
    assert.equal(
        store.view().diagrams.find((d) => d.id === 'debut-feature').tables[0].x,
        777
    );
});
test('bounds backups by count and actual UTF-8 bytes, even across diagrams', (t) => {
    const { store } = fixture(t, {
        policy: { perDiagram: 2, count: 3, bytes: 2000 },
        warn: () => {},
    });
    for (let i = 0; i < 7; i++)
        store.migrate({
            diagrams: [],
            backups: [
                {
                    diagramId: `id-${i % 2}`,
                    key: `backup-${i}`,
                    value: '한'.repeat(200),
                },
            ],
        });
    const backups = store.view().backups;
    assert.ok(backups.length <= 3);
    assert.ok(backups.reduce((n, b) => n + b.bytes, 0) <= 2000);
    assert.ok(backups.filter((b) => b.diagramId === 'id-0').length <= 2);
});
test('backup write failure does not prevent schema import, reading or primary saving', (t) => {
    const { store } = fixture(t, { warn: () => {} });
    store.syncSnapshots(snapshot(diagram()));
    store.db.exec(
        "CREATE TRIGGER fail_backup BEFORE INSERT ON backups BEGIN SELECT RAISE(FAIL,'disk full'); END"
    );
    store.syncSnapshots(snapshot({ ...diagram(), name: 'new schema' }, '2'));
    let value = store.view();
    assert.equal(value.diagrams[0].name, 'new schema');
    assert.ok(value.warning);
    value = store.mutate({
        revision: value.revision,
        action: 'replaceDiagram',
        params: {
            id: 'debut-main',
            diagram: { ...value.diagrams[0], name: 'still writable' },
        },
    });
    assert.equal(value.diagrams[0].name, 'still writable');
});
test('failed required writes roll back the transaction and revision', (t) => {
    const { store } = fixture(t);
    store.syncSnapshots(snapshot(diagram()));
    const before = store.view();
    store.db.exec(
        "CREATE TRIGGER fail_primary BEFORE INSERT ON diagrams BEGIN SELECT RAISE(FAIL,'disk full'); END"
    );
    assert.throws(() =>
        store.mutate({
            revision: before.revision,
            action: 'updateTable',
            params: { id: 'debut-main-table', attributes: { x: 999 } },
        })
    );
    assert.deepEqual(store.view(), before);
});

test('renames a diagram atomically and retains its filter, rows and default selection', (t) => {
    const { store } = fixture(t);
    store.syncSnapshots(snapshot(diagram()));
    let state = store.mutate({
        revision: store.view().revision,
        actions: [
            {
                action: 'updateConfig',
                params: { defaultDiagramId: 'debut-main' },
            },
            {
                action: 'updateDiagramFilter',
                params: {
                    diagramId: 'debut-main',
                    filter: { tableIds: ['debut-main-table'] },
                },
            },
        ],
    });
    state = store.mutate({
        revision: state.revision,
        action: 'updateDiagram',
        params: { id: 'debut-main', attributes: { id: 'renamed' } },
    });
    assert.equal(state.diagrams.length, 1);
    assert.equal(state.diagrams[0].id, 'renamed');
    assert.equal(state.diagrams[0].tables.length, 1);
    assert.equal(state.config.defaultDiagramId, 'renamed');
    assert.deepEqual(state.filters.renamed.tableIds, ['debut-main-table']);
});

test('preserves new Area and note IDs across subsequent edits and rolls back a failed multi-edit batch', (t) => {
    const { store } = fixture(t);
    store.syncSnapshots(snapshot(diagram()));
    let state = store.mutate({
        revision: store.view().revision,
        actions: [
            {
                action: 'addArea',
                params: {
                    diagramId: 'debut-main',
                    area: { id: 'area', name: 'A' },
                },
            },
            {
                action: 'addNote',
                params: {
                    diagramId: 'debut-main',
                    note: { id: 'note', content: 'N' },
                },
            },
        ],
    });
    assert.equal(state.diagrams[0].areas[0].id, 'area');
    assert.equal(state.diagrams[0].notes[0].id, 'note');
    state = store.mutate({
        revision: state.revision,
        action: 'updateNote',
        params: { id: 'note', attributes: { content: 'kept' } },
    });
    assert.equal(state.diagrams[0].notes[0].content, 'kept');
    const before = store.view();
    assert.throws(() =>
        store.mutate({
            revision: before.revision,
            actions: [
                {
                    action: 'updateTable',
                    params: { id: 'debut-main-table', attributes: { x: 999 } },
                },
                {
                    action: 'updateNote',
                    params: { id: 'missing', attributes: { content: 'fail' } },
                },
            ],
        })
    );
    assert.deepEqual(store.view(), before);
});

test('same Git commit with a different replay basis refreshes persisted schema in both directions', (t) => {
    const { store } = fixture(t);
    const sha = 'a'.repeat(40);
    const versioned = {
        id: 'atlas:sql-migrations:db/migration',
        kind: 'sql-migrations',
        runner: 'atlas',
        atlas: { mode: 'versioned', targets: ['db/migration'] },
        files: ['db/migration/001.sql'],
    };
    const declared = {
        id: 'atlas:atlas-schema:db/schema',
        kind: 'atlas-schema',
        runner: 'atlas',
        atlas: { mode: 'declarative', targets: ['db/schema'] },
        files: ['db/schema/users.sql'],
    };
    const files = new Map([
        ['db/migration/001.sql', 'CREATE TABLE users(id bigint);'],
        [
            'db/schema/users.sql',
            'CREATE TABLE users(id bigint); CREATE TABLE declared_only(id bigint);',
        ],
    ]);
    const revision = (source) =>
        `${sha}:${schemaReplayFingerprint(source, files)}:postgresql`;
    const first = diagram();
    store.syncSnapshots(snapshot(first, revision(versioned)));
    const next = structuredClone(first);
    next.tables.push({
        ...next.tables[0],
        id: 'declared-only',
        name: 'declared_only',
    });
    store.syncSnapshots(snapshot(next, revision(declared)));
    assert.deepEqual(
        store.view().diagrams[0].tables.map((table) => table.name),
        ['users', 'declared_only']
    );
    store.syncSnapshots(snapshot(first, revision(versioned)));
    assert.deepEqual(
        store.view().diagrams[0].tables.map((table) => table.name),
        ['users']
    );
    const common = {
        kind: 'flyway',
        runner: 'flyway',
        files: ['db/migration/001.sql'],
        profile: {
            schemas: ['first'],
            defaultSchema: 'first',
            placeholders: { schema: 'first' },
        },
    };
    assert.notEqual(
        schemaReplayFingerprint(common, files),
        schemaReplayFingerprint(
            {
                ...common,
                profile: {
                    schemas: ['second'],
                    defaultSchema: 'second',
                    placeholders: { schema: 'second' },
                },
            },
            files
        )
    );
});

test('records first-schema and later additions without saved settings while preserving manual layout provenance', (t) => {
    const f = fixture(t);
    const first = diagram();
    const scope = () =>
        f.store.view({ kind: 'business-domains', diagramId: first.id }).value;
    f.store.syncSnapshots(snapshot(first));
    assert.equal(scope().preserveLayout, false);
    assert.equal(scope().initialized, false);
    assert.deepEqual(scope().pendingTableIds, [first.tables[0].id]);
    f.store.mutate({
        revision: f.store.view().revision,
        action: 'updateTable',
        params: {
            diagramId: first.id,
            id: first.tables[0].id,
            attributes: { x: 8000, y: 7000 },
        },
    });
    assert.equal(scope().preserveLayout, true);
    assert.deepEqual(scope().pendingTableIds, []);
    const newer = diagram();
    newer.tables.push({ ...diagram('new').tables[0], name: 'educations' });
    f.store.syncSnapshots(snapshot(newer, '2'));
    assert.deepEqual(scope().pendingTableIds, [newer.tables[1].id]);
    const saved = f.store.view({
        kind: 'diagram',
        diagramId: first.id,
        includes: ['tables'],
    }).value;
    assert.equal(saved.tables[0].x, 8000);
    assert.equal(saved.tables[0].y, 7000);
    f.reopen();
    assert.equal(scope().preserveLayout, true);
    assert.deepEqual(scope().pendingTableIds, [newer.tables[1].id]);
});
test('tracks standalone table additions and retains completed classification history after Undo and SQLite reopen', (t) => {
    const f = fixture(t);
    const original = diagram('manual', 8000);
    f.store.mutate({
        revision: 0,
        action: 'addDiagram',
        params: { diagram: original },
    });
    const scope = () =>
        f.store.view({ kind: 'business-domains', diagramId: original.id })
            .value;
    assert.equal(scope().managed, false);
    assert.equal(scope().preserveLayout, true);
    assert.equal(scope().initialized, false);
    const fresh = { ...diagram('new').tables[0], name: 'new_records' };
    f.store.mutate({
        revision: f.store.view().revision,
        action: 'addTable',
        params: { diagramId: original.id, table: fresh },
    });
    assert.deepEqual(scope().pendingTableIds, [fresh.id]);
    const domain = {
        id: 'records',
        name: 'Records',
        color: '#123456',
        role: 'core',
        confidence: 'high',
        reason: 'Records',
    };
    f.store.mutate({
        revision: f.store.view().revision,
        actions: [...original.tables, fresh].map((table) => ({
            action: 'putTable',
            params: {
                diagramId: original.id,
                table: { ...table, businessDomain: domain },
            },
        })),
    });
    assert.equal(scope().initialized, true);
    assert.deepEqual(scope().pendingTableIds, []);
    f.store.mutate({
        revision: f.store.view().revision,
        actions: [...original.tables, fresh].map((table) => ({
            action: 'putTable',
            params: { diagramId: original.id, table },
        })),
    });
    assert.equal(scope().domains.length, 0);
    assert.equal(scope().initialized, true);
    assert.deepEqual(scope().pendingTableIds, []);
    f.reopen();
    assert.equal(scope().initialized, true);
    assert.deepEqual(scope().pendingTableIds, []);
});

test('marks new SQL/DBML diagrams as generated while JSON and template layouts retain their positions', (t) => {
    const f = fixture(t);
    const generated = diagram('from-sql');
    f.store.mutate({
        revision: 0,
        action: 'addDiagram',
        params: { diagram: generated, generatedLayout: true },
    });
    const fresh = f.store.view({
        kind: 'business-domains',
        diagramId: generated.id,
    }).value;
    assert.equal(fresh.preserveLayout, false);
    assert.equal(fresh.initialized, false);
    assert.deepEqual(fresh.pendingTableIds, [generated.tables[0].id]);
    const manual = { ...diagram('imported-json', 8000), generatedLayout: true };
    f.store.mutate({
        revision: f.store.view().revision,
        action: 'addDiagram',
        params: { diagram: manual },
    });
    const imported = f.store.view({
        kind: 'business-domains',
        diagramId: manual.id,
    }).value;
    assert.equal(imported.preserveLayout, true);
    assert.deepEqual(imported.pendingTableIds, []);
    assert.equal(
        f.store.view({
            kind: 'diagram',
            diagramId: manual.id,
            includes: ['tables'],
        }).value.tables[0].x,
        8000
    );
});

test('deleting and reimporting a standalone diagram clears its old automatic initialization state', (t) => {
    const f = fixture(t);
    const imported = diagram('same-id');
    f.store.mutate({
        revision: 0,
        action: 'addDiagram',
        params: { diagram: imported },
    });
    f.store.mutate({
        revision: f.store.view().revision,
        action: 'putTable',
        params: {
            diagramId: imported.id,
            table: {
                ...imported.tables[0],
                businessDomain: {
                    id: 'identity',
                    name: 'Identity',
                    color: '#123456',
                    role: 'core',
                    confidence: 'high',
                    reason: 'Identity',
                },
            },
        },
    });
    assert.equal(
        f.store.view({ kind: 'business-domains', diagramId: imported.id }).value
            .initialized,
        true
    );
    f.store.mutate({
        revision: f.store.view().revision,
        action: 'deleteDiagram',
        params: { id: imported.id },
    });
    f.store.mutate({
        revision: f.store.view().revision,
        action: 'addDiagram',
        params: { diagram: imported },
    });
    assert.equal(
        f.store.view({ kind: 'business-domains', diagramId: imported.id }).value
            .initialized,
        false
    );
});

test('keeps new-table work after naming a table and detects DBML replacement additions', (t) => {
    const f = fixture(t);
    const original = diagram('manual', 8000);
    original.tables[0].businessDomain = {
        id: 'identity',
        name: 'Identity',
        color: '#123456',
        role: 'core',
        confidence: 'high',
        reason: 'Identity',
    };
    const mutate = (action, params) =>
        f.store.mutate({
            revision: f.store.view().revision,
            action,
            params,
        });
    const scope = () =>
        f.store.view({
            kind: 'business-domains',
            diagramId: original.id,
        }).value;
    mutate('addDiagram', { diagram: original });
    const fresh = { ...diagram('new').tables[0], name: 'table_2' };
    mutate('addTable', { diagramId: original.id, table: fresh });
    mutate('updateTable', {
        diagramId: original.id,
        id: fresh.id,
        attributes: { name: 'profiles', schema: 'account' },
    });
    assert.deepEqual(scope().pendingTableIds, [fresh.id]);
    const current = f.store.view().diagrams[0];
    const added = { ...diagram('from-dbml').tables[0], name: 'organizations' };
    mutate('replaceDiagram', {
        id: original.id,
        diagram: {
            ...current,
            tables: [...current.tables, added],
        },
    });
    assert.deepEqual(scope().pendingTableIds, [fresh.id, added.id]);
    assert.deepEqual(f.store.view().diagrams[0].tables[0], original.tables[0]);
    f.reopen();
    assert.deepEqual(scope().pendingTableIds, [fresh.id, added.id]);
    mutate('updateTable', {
        diagramId: original.id,
        id: fresh.id,
        attributes: { name: 'renamed_and_manually_moved', x: 9999 },
    });
    assert.deepEqual(scope().pendingTableIds, [added.id]);
});

test('history restoration preserves existing pending work without inventing a new automatic job', (t) => {
    const f = fixture(t),
        original = diagram('history');
    const mutate = (action, params) =>
        f.store.mutate({
            revision: f.store.view().revision,
            action,
            params,
        });
    mutate('addDiagram', { diagram: { ...original, tables: [] } });
    const restore = () =>
        mutate('addTable', {
            diagramId: original.id,
            table: original.tables[0],
            restoring: true,
        });
    const remove = () =>
        mutate('deleteTable', {
            diagramId: original.id,
            id: original.tables[0].id,
        });
    const scope = () =>
        f.store.view({ kind: 'business-domains', diagramId: original.id })
            .value;
    // Restoring a genuinely pending table must preserve its pre-delete state.
    mutate('addTable', { diagramId: original.id, table: original.tables[0] });
    remove();
    restore();
    assert.deepEqual(scope().pendingTableIds, [original.tables[0].id]);
    // Once classification consumed the marker, undoing that layout and restoring
    // Add Table must not create a second inference request.
    mutate('putTable', {
        diagramId: original.id,
        table: {
            ...original.tables[0],
            businessDomain: {
                id: 'identity',
                name: 'Identity',
                color: '#123456',
                role: 'core',
                confidence: 'high',
                reason: 'Identity',
            },
        },
    });
    mutate('putTable', { diagramId: original.id, table: original.tables[0] });
    assert.deepEqual(scope().pendingTableIds, []);
    remove();
    restore();
    assert.deepEqual(scope().pendingTableIds, []);
    f.reopen();
    assert.deepEqual(scope().pendingTableIds, []);
});
