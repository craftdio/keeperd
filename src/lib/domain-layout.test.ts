import { describe, expect, it } from 'vitest';
import type { DBTable } from './domain/db-table';
import { getTableDimensions } from './domain/db-table';
import type { DBRelationship } from './domain/db-relationship';
import type { Area } from './domain/area';
import type { Note } from './domain/note';
import {
    arrangeDomainTables,
    domainColors,
    domainSchemaInput,
    domainLayoutSnapshot,
    taxonomyColor,
    validateClassification,
} from './domain-layout';
import type { DomainClassification } from './domain-layout';

const table = (id: string, attrs: Partial<DBTable> = {}): DBTable => ({
    id,
    name: id,
    x: -500,
    y: -500,
    fields: [],
    indexes: [],
    createdAt: 0,
    isView: false,
    color: '#000000',
    ...attrs,
});
const classification = (tables: DBTable[]): DomainClassification => ({
    model: 'test',
    domains: [
        { id: 'school', name: 'School education' },
        { id: 'identity', name: 'Identity' },
    ],
    assignments: tables.map((t, i) => ({
        tableId: t.id,
        domainId: i % 3 === 0 ? 'identity' : 'school',
        role: i % 5 === 0 ? 'taxonomy' : 'core',
        reason: 'Evidence',
        confidence: 'high',
    })),
});
const overlaps = (
    a: { x: number; y: number; width: number; height: number },
    b: { x: number; y: number; width: number; height: number }
) =>
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y;

describe('business domain layout', () => {
    it('captures only visible layout metadata, including independent ownership and topic, without sending fields', () => {
        const value = table('education', {
            x: 345,
            y: -120,
            width: 420,
            businessDomain: {
                id: 'people',
                name: 'People',
                color: '#123456',
                role: 'core',
                confidence: 'high',
                reason: 'Private reason',
                placementGroup: { id: 'school', name: 'School' },
                anchorTableId: 'deleted',
                layoutRole: 'detail',
            },
        });
        const snapshot = domainLayoutSnapshot([value], 'preview');
        expect(snapshot.source).toBe('preview');
        expect(snapshot.tables[0]).toMatchObject({
            tableId: 'education',
            x: 345,
            y: -120,
            width: 420,
            color: '#000000',
            domain: { id: 'people', name: 'People' },
            placementGroup: { id: 'school', name: 'School' },
            anchorTableId: null,
        });
        expect(snapshot.tables[0]).not.toHaveProperty('fields');
        expect(snapshot.tables[0]).not.toHaveProperty('businessDomain');
        expect(JSON.stringify(snapshot)).not.toContain('Private reason');
    });
    it('keeps multi-domain placement stable when strong and shared-reference FKs arrive in a different order', () => {
        const tables = Array.from({ length: 20 }, (_, i) => table('id' + i));
        const plan = classification(tables);
        const relationships = tables.slice(1).flatMap((t) =>
            tables.slice(0, 5).map((other) => ({
                sourceTableId: t.id,
                targetTableId: other.id,
            }))
        ) as DBRelationship[];
        const positions = (rels: DBRelationship[]) =>
            new Map(
                arrangeDomainTables({
                    tables,
                    relationships: rels,
                    classification: plan,
                }).tables.map((t) => [t.id, [t.x, t.y, t.color]])
            );
        expect(positions(relationships)).toEqual(
            positions([...relationships].reverse())
        );
    });
    it.each(['orders', 'courses'])(
        'places an explicit %s root beside its owned records rather than following a shared vocabulary',
        (subject) => {
            const tables = [
                subject,
                `${subject}_details`,
                `${subject}_events`,
                'shared_codes',
            ].map((id) => table(id));
            const plan: DomainClassification = {
                model: 'test',
                domains: [{ id: 'business', name: 'Business' }],
                assignments: tables.map((t, i) => ({
                    tableId: t.id,
                    domainId: 'business',
                    role: i === 3 ? 'taxonomy' : 'core',
                    confidence: 'high',
                    reason: 'Schema evidence',
                    layoutRole:
                        i === 0
                            ? 'root'
                            : i === 1
                              ? 'detail'
                              : i === 2
                                ? 'history'
                                : 'reference',
                    anchorTableId: i === 1 || i === 2 ? subject : null,
                })),
            };
            const relationships = tables.slice(0, 3).map((t) => ({
                sourceTableId: t.id,
                targetTableId: 'shared_codes',
            })) as DBRelationship[];
            const layout = arrangeDomainTables({
                tables,
                relationships,
                classification: plan,
            });
            const root = layout.tables[0];
            for (const detail of layout.tables.slice(1, 3)) {
                const d = getTableDimensions(detail),
                    r = getTableDimensions(root);
                const gap = Math.max(
                    0,
                    detail.x - root.x - r.width,
                    root.x - detail.x - d.width,
                    detail.y - root.y - r.height,
                    root.y - detail.y - d.height
                );
                expect(gap).toBeLessThanOrEqual(80);
            }
            const reversed = arrangeDomainTables({
                tables: [...tables].reverse(),
                relationships: [...relationships].reverse(),
                classification: plan,
            });
            expect(
                new Map(reversed.tables.map((t) => [t.id, [t.x, t.y, t.color]]))
            ).toEqual(
                new Map(layout.tables.map((t) => [t.id, [t.x, t.y, t.color]]))
            );
        }
    );
    it('validates same-domain acyclic placement hints while accepting legacy results', () => {
        const tables = ['account', 'profile', 'invoice'].map((id) => table(id));
        const plan = classification(tables);
        plan.assignments[1].anchorTableId = 'invoice';
        plan.assignments[1].layoutRole = 'detail';
        expect(
            validateClassification(plan, tables).assignments[1].anchorTableId
        ).toBe('invoice');
        const cross = structuredClone(plan);
        cross.assignments[1].anchorTableId = 'account';
        expect(() => validateClassification(cross, tables)).toThrow();
        plan.assignments[2].anchorTableId = 'profile';
        expect(() => validateClassification(plan, tables)).toThrow();
        expect(() =>
            validateClassification(classification(tables), tables)
        ).not.toThrow();
    });
    it('keeps business domains separate while placing FK-linked roots near each other', () => {
        const tables = ['companies', 'job_postings', 'job_applications'].map(
            (id) => table(id)
        );
        const result: DomainClassification = {
            model: 'test',
            domains: tables.map(({ id }) => ({ id, name: id })),
            assignments: tables.map(({ id }) => ({
                tableId: id,
                domainId: id,
                role: 'core',
                confidence: 'high',
                reason: 'Independent business purpose and lifecycle',
            })),
        };
        const relationships = [
            { sourceTableId: 'job_postings', targetTableId: 'companies' },
            {
                sourceTableId: 'job_applications',
                targetTableId: 'job_postings',
            },
        ] as DBRelationship[];
        const layout = arrangeDomainTables({
            tables,
            relationships,
            classification: result,
        });
        expect(layout.clusters.map(({ id }) => id).sort()).toEqual(
            tables.map(({ id }) => id).sort()
        );
        expect(new Set(layout.tables.map(({ color }) => color)).size).toBe(3);
    });
    it('omits dangling FK endpoints and bounds optional comments without mutating the diagram', () => {
        const fields = [
            {
                id: 'id',
                name: 'id',
                type: { id: 'bigint', name: 'bigint' },
                comments: 'column'.repeat(1000),
            },
        ] as DBTable['fields'];
        const tables = [
            table('a', { fields, comments: 'table'.repeat(1000) }),
            table('b', { fields }),
        ];
        const valid = {
            sourceTableId: 'a',
            targetTableId: 'b',
            sourceFieldId: 'id',
            targetFieldId: 'id',
        };
        const relationships = [
            valid,
            { ...valid, sourceFieldId: 'deleted' },
            { ...valid, targetFieldId: 'deleted' },
            { ...valid, targetTableId: 'missing' },
        ] as DBRelationship[];
        const body = domainSchemaInput(tables, relationships, [], '', 'en');
        expect(body.relationships).toEqual([valid]);
        expect(body.tables[0].comments).toHaveLength(4000);
        expect(body.tables[0].fields[0].comments).toHaveLength(4000);
        expect(tables[0].comments).toHaveLength(5000);
        expect(fields[0].comments).toHaveLength(6000);
    });
    it('keeps preview colors consistent when manual corrections empty a domain', () => {
        const tables = [table('a'), table('b')];
        const edited = classification(tables);
        edited.assignments = edited.assignments.map((item) => ({
            ...item,
            domainId: 'school',
        }));
        const applied = {
            ...edited,
            domains: edited.domains.filter((domain) => domain.id === 'school'),
        };
        expect(domainColors(edited).get('school')).toBe(
            domainColors(applied).get('school')
        );
        expect(domainColors(edited).has('identity')).toBe(false);
    });
    it('places variable-sized tables and domains without collisions and makes taxonomy gray', () => {
        const tables = Array.from({ length: 80 }, (_, i) =>
            table(`t${i}`, {
                width: i % 2 ? 450 : 224,
                expanded: true,
                fields: Array.from({ length: i % 18 }, () => ({
                    name: 'id',
                })) as DBTable['fields'],
            })
        );
        const relationships = tables.slice(1).map((t, i) => ({
            sourceTableId: tables[i].id,
            targetTableId: t.id,
        })) as DBRelationship[];
        const original = JSON.stringify(tables);
        const plan = classification(tables);
        const layout = arrangeDomainTables({
            tables,
            relationships,
            classification: plan,
        });
        expect(JSON.stringify(tables)).toBe(original);
        expect(layout.tables.map((t) => t.id)).toEqual(tables.map((t) => t.id));
        const bounds = layout.tables.map((t) => ({
            ...getTableDimensions(t),
            x: t.x,
            y: t.y,
        }));
        for (let i = 0; i < bounds.length; i++)
            for (let j = i + 1; j < bounds.length; j++)
                expect(overlaps(bounds[i], bounds[j])).toBe(false);
        expect(overlaps(layout.clusters[0], layout.clusters[1])).toBe(false);
        for (const cluster of layout.clusters)
            for (const id of cluster.tableIds) {
                const t = layout.tables.find((item) => item.id === id)!;
                const d = getTableDimensions(t);
                expect(t.x).toBeGreaterThanOrEqual(cluster.x);
                expect(t.x + d.width).toBeLessThanOrEqual(
                    cluster.x + cluster.width
                );
                expect(t.y + d.height).toBeLessThanOrEqual(
                    cluster.y + cluster.height
                );
            }
        for (const item of plan.assignments.filter(
            (a) => a.role === 'taxonomy'
        ))
            expect(
                layout.tables.find((t) => t.id === item.tableId)!.color
            ).toBe(taxonomyColor);
        const schoolColors = new Set(
            layout.tables
                .filter((t) =>
                    plan.assignments.some(
                        (a) =>
                            a.tableId === t.id &&
                            a.domainId === 'school' &&
                            a.role !== 'taxonomy'
                    )
                )
                .map((t) => t.color)
        );
        expect(schoolColors.size).toBe(1);
        expect(
            arrangeDomainTables({ tables, relationships, classification: plan })
        ).toEqual(layout);
    });

    it('preserves Area members (including geometric membership) and clears Areas and notes', () => {
        const areas: Area[] = [
            {
                id: 'existing',
                name: 'Auth',
                x: 0,
                y: 0,
                width: 1000,
                height: 800,
                color: '#123456',
            },
        ];
        const notes: Note[] = [
            {
                id: 'note',
                x: 2000,
                y: 0,
                width: 500,
                height: 500,
                content: 'private note',
                color: '#123456',
            },
        ];
        const tables = [
            table('assigned', { x: 30, y: 50, parentAreaId: 'existing' }),
            table('geometric', { x: 400, y: 100 }),
            table('free'),
        ];
        const result = classification(tables);
        const layout = arrangeDomainTables({
            tables,
            relationships: [],
            areas,
            notes,
            classification: result,
        });
        expect(layout.tables[0]).toMatchObject({
            x: 30,
            y: 50,
            parentAreaId: 'existing',
        });
        expect(layout.tables[1]).toMatchObject({ x: 400, y: 100 });
        expect(layout.tables[2].x).toBeGreaterThan(2500);
        const detached = arrangeDomainTables({
            tables,
            relationships: [],
            areas,
            notes,
            classification: result,
            preserveAreas: false,
        });
        expect(
            detached.tables.every((t) => t.parentAreaId === null && t.x > 2500)
        ).toBe(true);
    });

    it('keeps schema-qualified duplicates distinct and rejects omitted, invented or duplicate assignments', () => {
        const tables = [
            table('public:user', { name: 'users', schema: 'public' }),
            table('legacy:user', { name: 'users', schema: 'legacy' }),
        ];
        const good = classification(tables);
        expect(validateClassification(good, tables).assignments).toHaveLength(
            2
        );
        for (const assignments of [
            [good.assignments[0]],
            [good.assignments[0], good.assignments[0]],
            [
                good.assignments[0],
                { ...good.assignments[1], tableId: 'invented' },
            ],
        ])
            expect(() =>
                validateClassification({ ...good, assignments }, tables)
            ).toThrow();
    });

    it('sends semantic schema only and excludes actual row data, field defaults and note content', () => {
        const tables = [
            table('a', {
                fields: [
                    {
                        id: 'id',
                        name: 'id',
                        type: { name: 'bigint' },
                        default: 'private default',
                        comments: 'PK',
                    },
                ] as DBTable['fields'],
                comments: 'School',
                schema: 'public',
            }),
        ];
        const raw = domainSchemaInput(tables, [], [], 'School context', 'ko');
        expect(raw.tables[0]).toMatchObject({
            comments: 'School',
            schema: 'public',
            fields: [{ comments: 'PK', name: 'id', type: 'bigint' }],
        });
        expect(JSON.stringify(raw)).not.toContain('private default');
        expect(raw.tables[0]).not.toHaveProperty('x');
    });
});

it('rejects incomplete spatial coverage and permits cross-color anchors only inside one spatial group', () => {
    const tables = [table('person'), table('school'), table('record')];
    const value: DomainClassification = {
        model: 'test',
        domains: [
            { id: 'people', name: 'People' },
            { id: 'schools', name: 'Schools' },
        ],
        placementGroups: [
            { id: 'identity-topic', name: 'Identity topic' },
            { id: 'education-topic', name: 'Education topic' },
        ],
        assignments: tables.map((t) => ({
            tableId: t.id,
            domainId: t.id === 'school' ? 'schools' : 'people',
            placementGroupId:
                t.id === 'person' ? 'identity-topic' : 'education-topic',
            role: 'core',
            confidence: 'high',
            reason: 'Row identity',
            layoutRole: t.id === 'record' ? 'detail' : 'root',
            anchorTableId: t.id === 'record' ? 'school' : null,
        })),
    };
    expect(validateClassification(value, tables)).toEqual(value);
    for (const corrupt of [
        (v: DomainClassification) => {
            v.placementGroups!.push({ id: 'unused', name: 'Unused' });
        },
        (v: DomainClassification) => {
            v.assignments[2].anchorTableId = 'person';
        },
        (v: DomainClassification) => {
            v.assignments[2].placementGroupId = 'unknown';
        },
        (v: DomainClassification) => {
            v.assignments.pop();
        },
    ]) {
        const bad = structuredClone(value);
        corrupt(bad);
        expect(() => validateClassification(bad, tables)).toThrow();
    }
});
