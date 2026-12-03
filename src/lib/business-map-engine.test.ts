import { describe, it, expect, vi } from 'vitest';
import ELK from 'elkjs/lib/elk.bundled.js';
import { computeBusinessMap } from './business-map-engine';
import {
    routeFixedGeometry,
    routeIsClear,
    businessTableDimensions,
} from './business-map-routing';
import type { DBTable } from './domain/db-table';
import type { DBRelationship } from './domain/db-relationship';
import type { DomainClassification } from './domain-layout';
const table = (id: string, name = id): DBTable => ({
    id,
    name,
    x: -100,
    y: -100,
    color: '#000000',
    fields: [
        {
            id: `${id}-id`,
            name: 'id',
            type: { id: 'bigint', name: 'bigint' },
            primaryKey: true,
            nullable: false,
            unique: false,
            createdAt: 0,
        },
    ],
    indexes: [],
    createdAt: 0,
    isView: false,
});
const sample = (subject: string) => {
    const tables = [
        table('account'),
        table('root', subject),
        table('details'),
        table('history'),
        table('codes'),
    ];
    const classification: DomainClassification = {
        model: 'test',
        domains: [
            { id: 'identity', name: 'Identity' },
            { id: 'work', name: subject },
            { id: 'reference', name: 'Shared reference' },
        ],
        assignments: tables.map((t, i) => ({
            tableId: t.id,
            domainId: i === 0 ? 'identity' : i === 4 ? 'reference' : 'work',
            role: i === 4 ? 'taxonomy' : 'core',
            confidence: 'high',
            reason: 'Schema evidence',
            layoutRole:
                i === 2
                    ? 'detail'
                    : i === 3
                      ? 'history'
                      : i === 4
                        ? 'reference'
                        : 'root',
            anchorTableId: i === 2 || i === 3 ? 'root' : null,
        })),
    };
    const relationships = [
        ['root', 'account'],
        ['details', 'root'],
        ['history', 'root'],
        ['root', 'codes'],
    ].map(([s, t], i) => ({
        id: `e${i}`,
        sourceTableId: s,
        targetTableId: t,
        sourceFieldId: `${s}-id`,
        targetFieldId: `${t}-id`,
    })) as DBRelationship[];
    return {
        tables,
        classification,
        relationships,
        areas: [],
        notes: [],
        preserveAreas: false,
    };
};
describe('business map coverage and obstacle routing', () => {
    it('continues a preview without moving any table for a reason-only correction and retains every FK', async () => {
        const input = sample('orders'),
            elk = new ELK();
        const first = await computeBusinessMap(input, (g) => elk.layout(g));
        const { annotateDomainTables } =
            await import('./incremental-domain-layout');
        const current = annotateDomainTables(
            first.tables,
            first.classification,
            new Map(first.colors)
        ).map((t) => ({ ...t, x: t.x + 1234, y: t.y - 777 }));
        const classification = structuredClone(first.classification);
        classification.assignments[0].reason = 'Clarified business evidence';
        const unusedLayout = vi.fn();
        const out = await computeBusinessMap(
            {
                ...input,
                tables: current,
                classification,
                previousLayout: {
                    classification: first.classification,
                    clusters: first.clusters,
                },
            },
            unusedLayout
        );
        expect(unusedLayout).not.toHaveBeenCalled();
        expect(out.tables.map((t) => [t.id, t.x, t.y, t.color])).toEqual(
            current.map((t) => [t.id, t.x, t.y, t.color])
        );
        expect(out.routes.map((r) => r.id).sort()).toEqual(
            input.relationships.map((r) => r.id).sort()
        );
        expect(out.classification.assignments[0].reason).toBe(
            'Clarified business evidence'
        );
    });
    it.each(['orders', 'courses'])(
        'lays out %s by real domain edges and owned records, with every table and FK',
        async (subject) => {
            const input = sample(subject),
                elk = new ELK();
            const out = await computeBusinessMap(input, (g) => elk.layout(g));
            expect(out.tables.map((t) => t.id).sort()).toEqual(
                input.tables.map((t) => t.id).sort()
            );
            expect(out.routes.map((r) => r.id).sort()).toEqual(
                input.relationships.map((r) => r.id).sort()
            );
            for (const a of out.geometry.boxes)
                for (const b of out.geometry.boxes)
                    if (a.id !== b.id)
                        expect(
                            a.x >= b.x + b.width ||
                                a.x + a.width <= b.x ||
                                a.y >= b.y + b.height ||
                                a.y + a.height <= b.y
                        ).toBe(true);
            for (const route of out.routes) {
                const e = out.geometry.edges.find((e) => e.id === route.id)!;
                expect(
                    routeIsClear(
                        route.points,
                        out.geometry.boxes,
                        e.source,
                        e.target
                    )
                ).toBe(true);
            }
            const reversed = await computeBusinessMap(
                {
                    ...input,
                    tables: [...input.tables].reverse(),
                    relationships: [...input.relationships].reverse(),
                },
                (g) => elk.layout(g)
            );
            expect(
                new Map(reversed.tables.map((t) => [t.id, [t.x, t.y]]))
            ).toEqual(new Map(out.tables.map((t) => [t.id, [t.x, t.y]])));
        }
    );
    it('rejects incomplete provider graphs before any candidate can be applied', async () => {
        const input = sample('orders');
        await expect(
            computeBusinessMap(input, async (g) => ({ ...g, children: [] }))
        ).rejects.toThrow('coverage');
        const bad = structuredClone(input);
        bad.classification.assignments.pop();
        await expect(computeBusinessMap(bad, async (g) => g)).rejects.toThrow();
    });
    it('keeps every fixed Area member while moving other tables', async () => {
        const input = sample('orders');
        input.tables[0] = {
            ...input.tables[0],
            x: 30,
            y: 50,
            parentAreaId: 'fixed',
        };
        const area = {
            id: 'fixed',
            name: 'Fixed',
            x: 0,
            y: 0,
            width: 600,
            height: 800,
            color: '#000000',
        };
        const out = await computeBusinessMap(
            { ...input, preserveAreas: true, areas: [area] },
            (g) => new ELK().layout(g)
        );
        expect(out.tables.find((t) => t.id === 'account')).toMatchObject({
            x: 30,
            y: 50,
            parentAreaId: 'fixed',
        });
        expect(out.tables).toHaveLength(5);
        expect(out.routes).toHaveLength(4);
    });
    it('routes around a note and preserves self-references as visible loops', () => {
        const boxes = [
            { id: 'a', x: 0, y: 0, width: 200, height: 200 },
            { id: 'b', x: 800, y: 0, width: 200, height: 200 },
            { id: 'note:n', x: 350, y: -50, width: 200, height: 300 },
        ];
        const edges = [
            { id: 'fk', source: 'a', target: 'b', sourceY: 60, targetY: 60 },
            { id: 'self', source: 'a', target: 'a', sourceY: 60, targetY: 60 },
        ];
        for (const route of routeFixedGeometry({ boxes, edges })) {
            const e = edges.find((e) => e.id === route.id)!;
            expect(routeIsClear(route.points, boxes, e.source, e.target)).toBe(
                true
            );
            expect(
                new Set(route.points.map((p) => `${p.x},${p.y}`)).size
            ).toBeGreaterThan(2);
        }
    });
    it('accounts for all visible fields when tables have different heights', () => {
        const a = table('a');
        expect(
            businessTableDimensions({
                ...a,
                expanded: true,
                fields: Array.from({ length: 30 }, (_, i) => ({
                    ...a.fields[0],
                    id: String(i),
                })),
            }).height
        ).toBeGreaterThan(businessTableDimensions(a).height);
    });
    it('leaves usable FK exit space beside independent roots in one domain', async () => {
        const tables = ['identity', 'operator', 'reset_token', 'report'].map(
            (id) => table(id)
        );
        const classification: DomainClassification = {
            model: 'test',
            domains: [
                { id: 'staff', name: 'Staff identity' },
                { id: 'reports', name: 'Reports' },
            ],
            assignments: tables.map((t, i) => ({
                tableId: t.id,
                domainId: i === 3 ? 'reports' : 'staff',
                role: 'core',
                confidence: 'high',
                reason: 'Independent lifecycle',
                layoutRole: 'root',
                anchorTableId: null,
            })),
        };
        const relationships = [
            {
                id: 'report-operator',
                sourceTableId: 'report',
                sourceFieldId: 'report-id',
                targetTableId: 'operator',
                targetFieldId: 'operator-id',
            },
        ] as DBRelationship[];
        const out = await computeBusinessMap(
            {
                tables,
                classification,
                relationships,
                areas: [],
                notes: [],
                preserveAreas: false,
            },
            (g) => new ELK().layout(g)
        );
        expect(out.tables).toHaveLength(4);
        const route = out.routes[0];
        expect(
            routeIsClear(route.points, out.geometry.boxes, 'report', 'operator')
        ).toBe(true);
    });
    it('honors root ownership independently of physical FK direction', async () => {
        const input = sample('orders');
        const normal = await computeBusinessMap(input, (g) =>
            new ELK().layout(g)
        );
        input.relationships[1] = {
            ...input.relationships[1],
            sourceTableId: 'root',
            sourceFieldId: 'root-id',
            targetTableId: 'details',
            targetFieldId: 'details-id',
        };
        const reversed = await computeBusinessMap(input, (g) =>
            new ELK().layout(g)
        );
        expect(new Map(normal.tables.map((t) => [t.id, [t.x, t.y]]))).toEqual(
            new Map(reversed.tables.map((t) => [t.id, [t.x, t.y]]))
        );
        expect(reversed.routes).toHaveLength(input.relationships.length);
    });
    it('rejects missing child coordinates and normalizes negative outer coordinates away from fixed Areas', async () => {
        const input = sample('orders'),
            elk = new ELK();
        await expect(
            computeBusinessMap(input, async (g) => {
                const out = await elk.layout(g);
                if (g.id === 'business-relations') delete out.children![0].x;
                return out;
            })
        ).rejects.toThrow('coordinates');
        const out = await computeBusinessMap(input, async (g) => {
            const out = await elk.layout(g);
            if (g.layoutOptions?.['elk.algorithm'] === 'sporeOverlap')
                out.children?.forEach((n) => {
                    n.x = n.x! - 100000;
                    n.y = n.y! - 100000;
                });
            return out;
        });
        expect(out.tables.every((t) => t.x >= 100 && t.y >= 100)).toBe(true);
    });
    it('evaluates gateway and compact candidates and selects the best complete map', async () => {
        const input = sample('courses');
        const out = await computeBusinessMap(input, (g) => new ELK().layout(g));
        expect(out.candidates!.length).toBeGreaterThan(1);
        expect(out.quality!.score).toBe(
            Math.min(...out.candidates!.map((c) => c.quality.score))
        );
        expect(out.quality!.overlaps).toBe(0);
        expect(out.tables).toHaveLength(input.tables.length);
    });

    it('retains the semantic center and fans its owned records to both sides in the complete engine', async () => {
        const tables = Array.from({ length: 13 }, (_, i) => table(`item${i}`));
        const assignments: DomainClassification['assignments'] = tables.map(
            (t, i) => ({
                tableId: t.id,
                domainId: 'work',
                role: 'core',
                confidence: 'high',
                reason: 'Schema ownership',
                layoutRole: i ? 'detail' : 'root',
                anchorTableId: i ? tables[0].id : null,
            })
        );
        const out = await computeBusinessMap(
            {
                tables,
                relationships: [],
                areas: [],
                notes: [],
                preserveAreas: false,
                classification: {
                    model: 'test',
                    domains: [{ id: 'work', name: 'Work' }],
                    assignments,
                },
            },
            (g) => new ELK().layout(g)
        );
        const root = out.tables.find((t) => t.id === tables[0].id)!;
        const details = out.tables.filter((t) => t.id !== root.id);
        expect(details.some((t) => t.x < root.x)).toBe(true);
        expect(details.some((t) => t.x > root.x)).toBe(true);
        expect(out.clusters[0].height / out.clusters[0].width).toBeLessThan(
            2.5
        );
    });

    it('keeps progress monotonic and the result stable when FK input order changes', async () => {
        const input = sample('courses');
        const progress = new Map<string, number[]>();
        const out = await computeBusinessMap(
            input,
            (g) => new ELK().layout(g),
            (stage, done, total) => {
                if (done !== undefined && total)
                    progress.set(stage, [
                        ...(progress.get(stage) ?? []),
                        done / total,
                    ]);
            }
        );
        for (const values of progress.values())
            for (let i = 1; i < values.length; i++)
                expect(values[i]).toBeGreaterThanOrEqual(values[i - 1]);
        const reverse = await computeBusinessMap(
            { ...input, relationships: [...input.relationships].reverse() },
            (g) => new ELK().layout(g)
        );
        expect(reverse.tables).toEqual(out.tables);
        expect(reverse.routes).toEqual(out.routes);
    });

    it('lays out 1000 tables and about1500 FK within the worker budget with one routed finalist', async () => {
        const tables = Array.from({ length: 1000 }, (_, i) => table(`t${i}`));
        const domains = Array.from({ length: 25 }, (_, i) => ({
            id: `d${i}`,
            name: `Business ${i}`,
        }));
        const assignments: DomainClassification['assignments'] = tables.map(
            (t, i) => ({
                tableId: t.id,
                domainId: `d${Math.floor(i / 40)}`,
                role: 'core',
                confidence: 'high',
                reason: 'Synthetic schema',
                layoutRole: i % 40 ? 'detail' : 'root',
                anchorTableId: i % 40 ? `t${i - (i % 40)}` : null,
            })
        );
        const pairs = tables.slice(1).map((_, j) => {
            const i = j + 1;
            return [i, i % 40 ? i - (i % 40) : i - 40];
        });
        for (let i = 2; i < 1000; i += 2) pairs.push([i, Math.max(0, i - 43)]);
        const relationships = pairs.map(([s, t], i) => ({
            id: `e${i}`,
            sourceTableId: `t${s}`,
            targetTableId: `t${t}`,
            sourceFieldId: `t${s}-id`,
            targetFieldId: `t${t}-id`,
        })) as DBRelationship[];
        const start = performance.now();
        const out = await computeBusinessMap(
            {
                tables,
                relationships,
                classification: { model: 'test', domains, assignments },
                areas: [],
                notes: [],
                preserveAreas: false,
            },
            (g) => new ELK().layout(g)
        );
        expect(out.tables).toHaveLength(1000);
        expect(out.routes).toHaveLength(relationships.length);
        expect(out.candidates).toHaveLength(1);
        expect(out.routes.every((r) => !r.obstructed)).toBe(true);
        expect(performance.now() - start).toBeLessThan(25000);
    }, 30000);
});

it('keeps one ownership color across separate spatial topics while retaining every table and real FK', async () => {
    const input = sample('Education');
    input.classification.domains = [
        { id: 'people', name: 'People' },
        { id: 'institutions', name: 'Institutions' },
        { id: 'reference', name: 'Reference' },
    ];
    input.classification.placementGroups = [
        { id: 'identity-topic', name: 'Identity topic' },
        { id: 'education-topic', name: 'Education topic' },
    ];
    input.classification.assignments = input.classification.assignments.map(
        (a) => ({
            ...a,
            domainId:
                a.tableId === 'root'
                    ? 'institutions'
                    : a.tableId === 'codes'
                      ? 'reference'
                      : 'people',
            placementGroupId:
                a.tableId === 'account' ? 'identity-topic' : 'education-topic',
        })
    );
    const out = await computeBusinessMap(input, (g) => new ELK().layout(g));
    expect(
        out.clusters.find((c) => c.id === 'education-topic')?.tableIds.sort()
    ).toEqual(['codes', 'details', 'history', 'root']);
    expect(
        out.clusters.find((c) => c.id === 'identity-topic')?.tableIds
    ).toEqual(['account']);
    const colors = new Map(out.tables.map((t) => [t.id, t.color]));
    expect(colors.get('account')).toBe(colors.get('details'));
    expect(colors.get('account')).toBe(colors.get('history'));
    expect(colors.get('root')).not.toBe(colors.get('details'));
    expect(colors.get('codes')).toBe('#94a3b8');
    expect(new Set(out.tables.map((t) => t.id))).toEqual(
        new Set(input.tables.map((t) => t.id))
    );
    expect(new Set(out.routes.map((r) => r.id))).toEqual(
        new Set(input.relationships.map((r) => r.id))
    );
});
