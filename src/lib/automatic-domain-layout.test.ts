import { expect, it } from 'vitest';
import type { DBTable } from './domain/db-table';
import type { DomainClassification } from './domain-layout';
import type { DomainLayoutScope } from './domain/business-domain';
import {
    automaticLayoutPlan,
    preserveAutomaticLayout,
} from './automatic-domain-layout';

const table = (id: string, x = 0, y = 0): DBTable => ({
    id,
    name: id,
    x,
    y,
    color: '#12ab34',
    fields: [],
    indexes: [],
    isView: false,
    createdAt: 0,
});
const scope = (attrs: Partial<DomainLayoutScope> = {}): DomainLayoutScope => ({
    key: 'repo',
    managed: true,
    domains: [],
    preserveLayout: false,
    initialized: false,
    pendingTableIds: [],
    ...attrs,
});
const result = (ids: string[]): DomainClassification => ({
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
});

it('arranges a zero-state schema fully without saved opt-in or Domain Apply', () => {
    const tables = [table('school'), table('enrollment')];
    expect(automaticLayoutPlan(tables, scope())).toMatchObject({
        mode: 'initial',
        targetTableIds: ['school', 'enrollment'],
        moveTableIds: ['school', 'enrollment'],
    });
    expect(
        automaticLayoutPlan(
            tables,
            scope({
                preserveLayout: true,
                pendingTableIds: ['school', 'enrollment'],
            })
        )?.mode
    ).toBe('initial');
});
it('bootstraps a manual layout without changing existing coordinates or colors and puts a new table next to its inferred group', () => {
    const old = table('school', 8000, 7000),
        fresh = table('enrollment', 0, 999999);
    const tables = [old, fresh];
    const plan = automaticLayoutPlan(
        tables,
        scope({ preserveLayout: true, pendingTableIds: [fresh.id] })
    )!;
    expect(plan).toMatchObject({
        mode: 'bootstrap',
        targetTableIds: ['school', 'enrollment'],
        moveTableIds: ['enrollment'],
    });
    const out = preserveAutomaticLayout({
        tables,
        relationships: [],
        classification: result(tables.map((t) => t.id)),
        plan,
    });
    expect(out[0]).toMatchObject({
        ...old,
        businessDomain: {
            id: 'education',
            placementGroup: { id: 'school', name: 'School' },
            color: old.color,
        },
    });
    expect(out[1].color).toBe(old.color);
    expect(Math.hypot(out[1].x - old.x, out[1].y - old.y)).toBeLessThan(1500);
    expect(out[1].businessDomain?.anchorTableId).toBeNull();
    for (let i = 0; i < tables.length; i++) {
        expect(out[i].id).toBe(tables[i].id);
        expect(out[i].fields).toBe(tables[i].fields);
        expect(out[i].indexes).toBe(tables[i].indexes);
    }
});
it('only annotates an existing unclassified manual layout when there are no new tables', () => {
    const tables = [
        table('school', 8000, 7000),
        table('enrollment', 8500, 7400),
    ];
    const plan = automaticLayoutPlan(tables, scope({ preserveLayout: true }))!;
    expect(plan.moveTableIds).toEqual([]);
    const out = preserveAutomaticLayout({
        tables,
        relationships: [],
        classification: result(tables.map((t) => t.id)),
        plan,
    });
    expect(out.map((t) => [t.x, t.y, t.color])).toEqual(
        tables.map((t) => [t.x, t.y, t.color])
    );
    expect(out.every((t) => t.businessDomain)).toBe(true);
});
it('does not classify repeatedly after Undo or a reload with no pending tables', () => {
    expect(
        automaticLayoutPlan(
            [table('school')],
            scope({ preserveLayout: true, initialized: true })
        )
    ).toBeUndefined();
    const classified = {
        ...table('school'),
        businessDomain: {
            id: 'education',
            name: 'Education',
            color: '#12ab34',
            role: 'core' as const,
            confidence: 'high' as const,
            reason: 'School',
        },
    };
    const plan = automaticLayoutPlan(
        [classified, table('enrollment')],
        scope({
            initialized: true,
            domains: [classified.businessDomain],
            pendingTableIds: ['enrollment'],
        })
    );
    expect(plan).toMatchObject({
        mode: 'incremental',
        targetTableIds: ['enrollment'],
        moveTableIds: ['enrollment'],
    });
});

it('does not expand a bootstrap retry into moving the manual tables it only annotated', () => {
    const tables = [
        table('school', 8000, 7000),
        table('enrollment', 0, 999999),
    ];
    const retry = automaticLayoutPlan(
        tables,
        scope({ preserveLayout: true, initialized: true }),
        true,
        {
            targetTableIds: ['school', 'enrollment'],
            moveTableIds: ['enrollment'],
        }
    )!;
    expect(retry.targetTableIds).toEqual(['school', 'enrollment']);
    expect(retry.moveTableIds).toEqual(['enrollment']);
    const out = preserveAutomaticLayout({
        tables,
        relationships: [],
        classification: result(tables.map((t) => t.id)),
        plan: retry,
    });
    expect(out[0]).toMatchObject({ x: 8000, y: 7000, color: tables[0].color });
    expect(out[1].y).not.toBe(999999);
});

it('defers id-only editor placeholders without omitting them from a full classification', () => {
    const draft = { ...table('draft'), name: 'table_2' };
    expect(automaticLayoutPlan([table('school'), draft], scope())?.mode).toBe(
        'deferred'
    );
    expect(
        automaticLayoutPlan([{ ...draft, name: 'profiles' }], scope())
    ).toMatchObject({
        mode: 'initial',
        targetTableIds: ['draft'],
    });
});

it('does not expand a retry without a validated plan to older unclassified tables', () => {
    const tables = [table('older'), table('new')];
    const plan = automaticLayoutPlan(
        tables,
        scope({
            preserveLayout: true,
            initialized: true,
            domains: [{ id: 'education', name: 'Education', color: '#abcdef' }],
            pendingTableIds: ['new'],
        }),
        true
    )!;
    expect(plan.targetTableIds).toEqual(['new']);
    expect(plan.moveTableIds).toEqual(['new']);
    const out = preserveAutomaticLayout({
        tables,
        relationships: [],
        classification: result(['new']),
        plan,
        catalog: [{ id: 'education', name: 'Education', color: '#abcdef' }],
    });
    expect(out[0]).toBe(tables[0]);
    expect(out[0].businessDomain).toBeUndefined();
    expect(out[1].color).toBe('#abcdef');
});

it('an abandoned draft does not block pending tables in an established map', () => {
    const plan = automaticLayoutPlan(
        [table('new'), { ...table('draft'), name: 'table_3' }],
        scope({
            initialized: true,
            preserveLayout: true,
            domains: [{ id: 'education', name: 'Education', color: '#abcdef' }],
            pendingTableIds: ['new', 'draft'],
        })
    )!;
    expect(plan.mode).toBe('incremental');
    expect(plan.targetTableIds).toEqual(['new']);
    expect(plan.moveTableIds).toEqual(['new']);
});
