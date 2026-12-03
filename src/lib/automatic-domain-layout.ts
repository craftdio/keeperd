import type { DBTable } from './domain/db-table';
import type { DomainLayoutScope } from './domain/business-domain';
import type { DomainClassification } from './domain-layout';
import { domainColors } from './domain-layout';
import {
    annotateDomainTables,
    arrangeNewDomainTables,
} from './incremental-domain-layout';

// The editor creates this id-only placeholder before the user names it.
// Wait for schema evidence rather than spending inference on an empty draft.
export const isAutomaticTableDraft = (table: DBTable) =>
    !table.businessDomain &&
    /^(?:table|view)_\d+$/.test(table.name) &&
    table.fields.every((field) => field.name === 'id');

export function automaticLayoutPlan(
    tables: DBTable[],
    scope: DomainLayoutScope,
    explicitRetry = false,
    retry?: {
        targetTableIds: string[];
        moveTableIds?: string[];
        initial?: boolean;
    }
) {
    const pending = new Set(scope.pendingTableIds ?? []);
    const missing = tables.filter((t) => !t.businessDomain);
    const initialized = scope.initialized ?? scope.domains.length > 0;
    if (initialized && !pending.size && !explicitRetry) return;
    const fresh =
        retry?.initial ||
        (!scope.domains.length &&
            (scope.preserveLayout === false ||
                (tables.length > 0 && tables.every((t) => pending.has(t.id)))));
    const bootstrap = !scope.domains.length;
    // Full bootstrap needs complete semantic coverage; report the wait visibly.
    // An established map can place other new tables independently of a draft.
    if (bootstrap && tables.some(isAutomaticTableDraft))
        return {
            mode: 'deferred' as const,
            targetTableIds: [],
            moveTableIds: [],
        };
    const candidates =
        fresh || (!initialized && bootstrap) || (bootstrap && pending.size > 0)
            ? missing
            : missing.filter(
                  (t) =>
                      pending.has(t.id) || retry?.targetTableIds.includes(t.id)
              );
    if (!candidates.length) return;
    const targetTableIds = candidates
        .filter(
            (t) =>
                !isAutomaticTableDraft(t) &&
                (!explicitRetry ||
                    !retry ||
                    retry.targetTableIds.includes(t.id))
        )
        .map((t) => t.id);
    if (!targetTableIds.length) return;
    const move = new Set(retry?.moveTableIds ?? [...pending]);
    return {
        mode: fresh
            ? ('initial' as const)
            : bootstrap
              ? ('bootstrap' as const)
              : ('incremental' as const),
        targetTableIds,
        moveTableIds: fresh
            ? targetTableIds
            : targetTableIds.filter((id) => move.has(id)),
    };
}
export type AutomaticLayoutPlan = NonNullable<
    ReturnType<typeof automaticLayoutPlan>
>;

export function subsetDomainClassification(
    result: DomainClassification,
    ids: Set<string>
): DomainClassification {
    const assignments = result.assignments
        .filter((a) => ids.has(a.tableId))
        .map((a) =>
            a.anchorTableId && !ids.has(a.anchorTableId)
                ? { ...a, anchorTableId: null }
                : a
        );
    const domains = new Set(assignments.map((a) => a.domainId));
    const groups = new Set(assignments.map((a) => a.placementGroupId));
    return {
        ...result,
        assignments,
        domains: result.domains.filter((d) => domains.has(d.id)),
        ...(result.placementGroups
            ? {
                  placementGroups: result.placementGroups.filter((g) =>
                      groups.has(g.id)
                  ),
              }
            : {}),
    };
}

// Bootstrap missing semantic metadata without moving or recoloring a user's map.
export function preserveAutomaticLayout({
    tables,
    classification,
    plan,
    ...rest
}: Omit<Parameters<typeof arrangeNewDomainTables>[0], 'targetTableIds'> & {
    plan: AutomaticLayoutPlan;
}) {
    const movable = new Set(plan.moveTableIds);
    const colors = domainColors(classification);
    const byId = new Map(tables.map((t) => [t.id, t]));
    const chosen = new Set<string>();
    for (const domain of rest.catalog ?? []) {
        colors.set(domain.id, domain.color);
        chosen.add(domain.id);
    }
    for (const a of classification.assignments) {
        const t = byId.get(a.tableId)!;
        if (
            movable.has(t.id) ||
            chosen.has(a.domainId) ||
            a.role === 'taxonomy'
        )
            continue;
        const color = t.businessDomain?.color ?? t.color;
        if (/^#[0-9a-f]{6}$/i.test(color)) {
            colors.set(a.domainId, color);
            chosen.add(a.domainId);
        }
    }
    const targets = new Set(plan.targetTableIds);
    const annotated = new Map(
        annotateDomainTables(
            tables.filter((t) => targets.has(t.id)),
            classification,
            colors
        ).map((t) => [t.id, t])
    );
    const fixed = tables.map((t) =>
        movable.has(t.id) ? t : (annotated.get(t.id) ?? t)
    );
    return movable.size
        ? arrangeNewDomainTables({
              ...rest,
              tables: fixed,
              classification: subsetDomainClassification(
                  classification,
                  movable
              ),
              targetTableIds: [...movable],
          })
        : fixed;
}
