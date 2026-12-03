import { expect, it } from 'vitest';
import type { DBTable } from './domain/db-table';
import { dbTableSchema, getTableDimensions } from './domain/db-table';
import type { DomainClassification } from './domain-layout';
import {
    annotateDomainTables,
    arrangeNewDomainTables,
} from './incremental-domain-layout';
import {
    applyRepositoryLayout,
    captureRepositoryLayout,
} from './repository-layout';
import { mergeBranchDiagram } from './local-branch-merge';
import { DatabaseType } from './domain/database-type';
import type { Diagram } from './domain/diagram';
import { domainColorDistance } from './domain-colors';

const table = (id: string, attrs: Partial<DBTable> = {}): DBTable => ({
    id,
    name: id,
    schema: 'public',
    x: 0,
    y: 0,
    width: 300,
    color: '#ff0000',
    fields: [],
    indexes: [],
    createdAt: 0,
    isView: false,
    ...attrs,
});
const businessDomain = {
    id: 'education',
    name: 'Education',
    color: '#0FA958',
    role: 'core' as const,
    confidence: 'high' as const,
    reason: 'School lifecycle',
};
const diagram = (id: string, tables: DBTable[]): Diagram => ({
    id,
    name: id,
    tables,
    relationships: [],
    areas: [],
    notes: [],
    createdAt: new Date(0),
    updatedAt: new Date(0),
    databaseType: DatabaseType.POSTGRESQL,
});
const result = (
    assignments: DomainClassification['assignments']
): DomainClassification => ({
    model: 'gpt-6-luna',
    domains: [
        { id: 'education', name: 'Education' },
        { id: 'billing', name: 'Billing' },
    ],
    assignments,
});
const item = (
    tableId: string,
    domainId: string,
    role: 'core' | 'taxonomy' = 'core'
) => ({
    tableId,
    domainId,
    role,
    confidence: 'high' as const,
    reason: 'Schema evidence',
});

it('moves only new tables near their domain, creates a new domain and avoids tables, Areas and notes', () => {
    const school = table('school', {
        x: 0,
        y: 0,
        businessDomain,
        color: businessDomain.color,
    });
    const old = table('users', {
        x: 1500,
        y: 900,
        businessDomain: {
            ...businessDomain,
            id: 'identity',
            name: 'Identity',
            color: '#6366f1',
        },
    });
    const tables = [
        school,
        old,
        table('edu', { y: 999999 }),
        table('level', { y: 999999 }),
        table('invoice', { y: 999999 }),
    ];
    const areas = [
        {
            id: 'school-area',
            name: 'School',
            color: '#6366f1',
            x: -30,
            y: -30,
            width: 360,
            height: 200,
        },
    ];
    const notes = [
        {
            id: 'note',
            content: 'Do not cover',
            color: '#ffffff',
            x: 390,
            y: -50,
            width: 400,
            height: 350,
        },
    ];
    const updated = arrangeNewDomainTables({
        tables,
        relationships: [],
        areas,
        notes,
        targetTableIds: ['edu', 'level', 'invoice'],
        classification: result([
            item('edu', 'education'),
            item('level', 'education', 'taxonomy'),
            item('invoice', 'billing'),
        ]),
    });
    expect(updated[0]).toBe(school);
    expect(updated[1]).toBe(old);
    expect(updated[2].color).toBe(businessDomain.color);
    expect(updated[2].businessDomain?.id).toBe('education');
    expect(
        Math.hypot(updated[2].x - school.x, updated[2].y - school.y)
    ).toBeLessThan(1500);
    expect(updated[3].color).toBe('#94a3b8');
    expect(updated[3].businessDomain?.color).toBe(businessDomain.color);
    expect(updated[4].businessDomain).toMatchObject({
        id: 'billing',
        name: 'Billing',
    });
    expect(updated[4].color).not.toBe(businessDomain.color);
    for (const current of updated.slice(2)) {
        const a = { ...current, ...getTableDimensions(current) };
        for (const other of [
            ...updated
                .filter((table) => table.id !== current.id)
                .map((table) => ({ ...table, ...getTableDimensions(table) })),
            ...areas,
            ...notes,
        ]) {
            expect(
                a.x < other.x + other.width &&
                    a.x + a.width > other.x &&
                    a.y < other.y + other.height &&
                    a.y + a.height > other.y
            ).toBe(false);
        }
    }
});

it('chooses a contrasting color for a new neighboring domain while preserving existing red and pink domains', () => {
    const old = [
        table('users', {
            x: 0,
            businessDomain: {
                ...businessDomain,
                id: 'identity',
                name: 'Identity',
                color: '#ff6363',
            },
            color: '#ff6363',
        }),
        table('jobs', {
            x: 650,
            businessDomain: {
                ...businessDomain,
                id: 'hiring',
                name: 'Hiring',
                color: '#ff6b8a',
            },
            color: '#ff6b8a',
        }),
    ];
    const classification = {
        model: 'test',
        domains: [{ id: 'billing', name: 'Billing' }],
        assignments: [item('invoice', 'billing')],
    };
    const updated = arrangeNewDomainTables({
        tables: [...old, table('invoice')],
        relationships: [],
        targetTableIds: ['invoice'],
        classification,
    });
    expect(updated[0]).toBe(old[0]);
    expect(updated[1]).toBe(old[1]);
    for (const existing of old)
        expect(
            domainColorDistance(updated[2].color, existing.color)
        ).toBeGreaterThan(0.18);
    expect(updated[2].businessDomain?.color).toBe(updated[2].color);
});

it('preserves semantic metadata through validation, sync, a different branch and an absent-table round trip', () => {
    const classified = annotateDomainTables([table('school')], {
        model: 'gpt-6.1-sol',
        domains: [{ id: 'education', name: 'Education' }],
        assignments: [item('school', 'education')],
    });
    const saved = dbTableSchema.parse(classified[0]);
    expect(saved.businessDomain).toMatchObject({
        id: 'education',
        role: 'core',
    });
    const previous = diagram('main', [saved]);
    const synced = mergeBranchDiagram(
        diagram('main', [table('new-id', { name: 'school' })]),
        previous
    );
    expect(synced.tables![0].businessDomain).toEqual(saved.businessDomain);
    const layout = captureRepositoryLayout('repo', synced);
    const absent = applyRepositoryLayout(diagram('without-school', []), layout);
    const retained = captureRepositoryLayout('repo', absent, layout);
    const other = applyRepositoryLayout(
        diagram('feature', [table('feature-school', { name: 'school' })]),
        retained
    );
    expect(other.tables![0].id).toBe('feature-school');
    expect(other.tables![0].businessDomain).toEqual(saved.businessDomain);
});

it('reuses a domain from an absent branch and rejects changing its identity', () => {
    const classification = {
        model: 'gpt-6-luna',
        domains: [{ id: 'education', name: 'Education' }],
        assignments: [item('new', 'education')],
    };
    const inputs = {
        tables: [table('new')],
        relationships: [],
        targetTableIds: ['new'],
        classification,
        catalog: [businessDomain],
    };
    expect(arrangeNewDomainTables(inputs)[0].color).toBe(businessDomain.color);
    expect(() =>
        arrangeNewDomainTables({
            ...inputs,
            classification: {
                ...classification,
                domains: [{ id: 'education', name: 'Changed' }],
            },
        })
    ).toThrow('identity');
});

it('clears an undone assignment across branches even after JSON persistence', () => {
    const classified = table('school', { businessDomain });
    const initial = captureRepositoryLayout(
        'repo',
        diagram('main', [classified])
    );
    const undone = captureRepositoryLayout(
        'repo',
        diagram('main', [table('school')]),
        initial
    );
    const restored = applyRepositoryLayout(
        diagram('feature', [{ ...classified, id: 'feature-school' }]),
        JSON.parse(JSON.stringify(undone))
    );
    expect(restored.tables![0].businessDomain).toBeNull();
});

it('keeps the domain color when its existing members are all gray taxonomy tables', () => {
    const classified = annotateDomainTables(
        [table('level', { color: '#94a3b8' })],
        {
            model: 'gpt-6.1-sol',
            domains: [{ id: 'education', name: 'Education' }],
            assignments: [item('level', 'education', 'taxonomy')],
        }
    );
    const updated = arrangeNewDomainTables({
        tables: [...classified, table('school')],
        relationships: [],
        targetTableIds: ['school'],
        classification: {
            model: 'gpt-6-luna',
            domains: [{ id: 'education', name: 'Education' }],
            assignments: [item('school', 'education')],
        },
    });
    expect(updated[0].color).toBe('#94a3b8');
    expect(updated[1].color).toBe(classified[0].businessDomain!.color);
    expect(updated[1].color).not.toBe('#94a3b8');
});

it('places a batch around a large diagram while preserving all 300 existing table objects', () => {
    const fixed = Array.from({ length: 300 }, (_, i) =>
        table(`old-${i}`, {
            x: (i % 30) * 500,
            y: Math.floor(i / 30) * 350,
            businessDomain,
        })
    );
    const fresh = Array.from({ length: 30 }, (_, i) =>
        table(`new-${i}`, { y: 999999 })
    );
    const updated = arrangeNewDomainTables({
        tables: [...fixed, ...fresh],
        relationships: [],
        targetTableIds: fresh.map((table) => table.id),
        classification: {
            model: 'gpt-6-luna',
            domains: [{ id: 'education', name: 'Education' }],
            assignments: fresh.map((table) => item(table.id, 'education')),
        },
    });
    fixed.forEach((table, index) => expect(updated[index]).toBe(table));
    for (const current of updated.slice(fixed.length)) {
        const a = { ...current, ...getTableDimensions(current) };
        for (const other of updated.filter(
            (table) => table.id !== current.id
        )) {
            const b = { ...other, ...getTableDimensions(other) };
            expect(
                a.x < b.x + b.width &&
                    a.x + a.width > b.x &&
                    a.y < b.y + b.height &&
                    a.y + a.height > b.y
            ).toBe(false);
        }
        expect(current.y).toBeLessThan(10000);
    }
});

it('places a new person record beside its spatial subject, preserves its person color and persists both identities', () => {
    const personDomain = {
        ...businessDomain,
        id: 'people',
        name: 'People',
        color: '#6366f1',
    };
    const schoolTopic = { id: 'school-topic', name: 'School topic' };
    const school = table('school', {
        x: 20000,
        businessDomain: { ...businessDomain, placementGroup: schoolTopic },
    });
    const person = table('person', {
        businessDomain: {
            ...personDomain,
            placementGroup: { id: 'identity-topic', name: 'Identity topic' },
        },
    });
    const record = table('person-school-record');
    const classification: DomainClassification = {
        model: 'test',
        domains: [{ id: 'people', name: 'People' }],
        placementGroups: [schoolTopic],
        assignments: [
            { ...item(record.id, 'people'), placementGroupId: schoolTopic.id },
        ],
    };
    const annotated = annotateDomainTables([record], classification);
    expect(
        dbTableSchema.parse(annotated[0]).businessDomain?.placementGroup
    ).toEqual(schoolTopic);
    const updated = arrangeNewDomainTables({
        tables: [person, school, record],
        relationships: [],
        targetTableIds: [record.id],
        classification,
    });
    expect(updated[0]).toEqual(person);
    expect(updated[1]).toEqual(school);
    expect(Math.abs(updated[2].x - school.x)).toBeLessThan(1000);
    expect(updated[2].color).toBe(personDomain.color);
    expect(updated[2].businessDomain?.placementGroup).toEqual(schoolTopic);
    const source = diagram('source', updated);
    const saved = captureRepositoryLayout('repo', source);
    const restored = applyRepositoryLayout(
        diagram(
            'restored',
            updated.map((t) => ({ ...t, x: -999, businessDomain: undefined }))
        ),
        saved
    );
    expect(
        restored.tables?.find((t) => t.id === record.id)?.businessDomain
            ?.placementGroup
    ).toEqual(schoolTopic);
});
