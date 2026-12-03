import { validPlacementIdentities } from '../../tools/local-erd/domain-layout-semantics.js';
import type { DBTable } from './domain/db-table';
import { getTableDimensions } from './domain/db-table';
import type { DBRelationship } from './domain/db-relationship';
import type { Area } from './domain/area';
import type { Note } from './domain/note';
import type { BusinessDomainSummary } from './domain/business-domain';
import { businessDomainCatalog } from './domain/business-domain';
import {
    domainColors,
    taxonomyColor,
    validateClassification,
    placementGroups,
    placementGroupId,
} from './domain-layout';
import type { DomainClassification } from './domain-layout';
import { allocateDomainColors, spatialDomainNeighbors } from './domain-colors';

export function annotateDomainTables(
    tables: DBTable[],
    classification: DomainClassification,
    colors: ReadonlyMap<string, string> = domainColors(classification)
): DBTable[] {
    const result = validateClassification(classification, tables);
    const names = new Map(
        result.domains.map((domain) => [domain.id, domain.name])
    );
    const groupNames = new Map(
        placementGroups(result).map((g) => [g.id, g.name])
    );
    const assignments = new Map(
        result.assignments.map((item) => [item.tableId, item])
    );
    return tables.map((table) => {
        const {
            domainId,
            placementGroupId: groupId,
            role,
            confidence,
            reason,
            layoutRole,
            anchorTableId,
        } = assignments.get(table.id)!;
        return {
            ...table,
            businessDomain: {
                id: domainId,
                name: names.get(domainId)!,
                color: colors.get(domainId)!,
                role,
                confidence,
                reason,
                layoutRole,
                anchorTableId,
                ...(groupId
                    ? {
                          placementGroup: {
                              id: groupId,
                              name: groupNames.get(groupId)!,
                          },
                      }
                    : {}),
            },
        };
    });
}

interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
    domainId?: string;
}
const box = (table: DBTable): Rect => ({
    x: table.x,
    y: table.y,
    ...getTableDimensions(table),
    domainId:
        table.businessDomain?.placementGroup?.id ?? table.businessDomain?.id,
});
const overlaps = (a: Rect, b: Rect, gap: number) =>
    a.x < b.x + b.width + gap &&
    a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap &&
    a.y + a.height + gap > b.y;

function vacantPosition(
    size: { width: number; height: number },
    anchors: Rect[],
    occupied: Rect[],
    protectedRects: Rect[],
    domainId: string
): { x: number; y: number } {
    const center = {
        x:
            anchors.reduce((sum, rect) => sum + rect.x + rect.width / 2, 0) /
            Math.max(1, anchors.length),
        y:
            anchors.reduce((sum, rect) => sum + rect.y + rect.height / 2, 0) /
            Math.max(1, anchors.length),
    };
    const distance = (p: { x: number; y: number }) =>
        (p.x + size.width / 2 - center.x) ** 2 +
        (p.y + size.height / 2 - center.y) ** 2;
    const around = (rect: Rect) => {
        const gap = rect.domainId === domainId ? 60 : 220;
        return [
            { x: rect.x + rect.width + gap, y: rect.y },
            { x: rect.x - size.width - gap, y: rect.y },
            { x: rect.x, y: rect.y - size.height - gap },
            { x: rect.x, y: rect.y + rect.height + gap },
        ];
    };
    const candidates = [...anchors]
        .sort((a, b) => distance(a) - distance(b))
        .slice(0, 24)
        .flatMap(around);
    if (anchors.length)
        candidates.push(
            ...around({
                x: Math.min(...anchors.map((r) => r.x)),
                y: Math.min(...anchors.map((r) => r.y)),
                width:
                    Math.max(...anchors.map((r) => r.x + r.width)) -
                    Math.min(...anchors.map((r) => r.x)),
                height:
                    Math.max(...anchors.map((r) => r.y + r.height)) -
                    Math.min(...anchors.map((r) => r.y)),
                domainId,
            })
        );
    // An Area or a dense cluster may block every immediate neighbor.
    candidates.push(
        ...[...occupied, ...protectedRects]
            .sort((a, b) => distance(a) - distance(b))
            .slice(0, 32)
            .flatMap(around)
    );
    candidates.sort(
        (a, b) => distance(a) - distance(b) || a.y - b.y || a.x - b.x
    );
    const clear = (point: { x: number; y: number }) => {
        const candidate = { ...point, ...size };
        return (
            occupied.every(
                (rect) =>
                    !overlaps(
                        candidate,
                        rect,
                        rect.domainId === domainId ? 40 : 180
                    )
            ) && protectedRects.every((rect) => !overlaps(candidate, rect, 40))
        );
    };
    const position = candidates.find(clear);
    if (position) return position;
    // Guaranteed free outer edges, choosing the one nearest the domain rather
    // than appending below the diagram. No existing table is moved.
    const all = [...occupied, ...protectedRects];
    return [
        {
            x: Math.max(0, ...all.map((r) => r.x + r.width)) + 220,
            y: center.y - size.height / 2,
        },
        {
            x: Math.min(0, ...all.map((r) => r.x)) - size.width - 220,
            y: center.y - size.height / 2,
        },
    ].sort((a, b) => distance(a) - distance(b))[0];
}

export function arrangeNewDomainTables({
    tables,
    relationships,
    areas = [],
    notes = [],
    targetTableIds,
    classification,
    catalog = [],
}: {
    tables: DBTable[];
    relationships: DBRelationship[];
    areas?: Area[];
    notes?: Note[];
    targetTableIds: string[];
    classification: DomainClassification;
    catalog?: BusinessDomainSummary[];
}): DBTable[] {
    const targets = new Set(targetTableIds);
    if (targets.size !== targetTableIds.length)
        throw new Error('Duplicate incremental target');
    const result = validateClassification(
        classification,
        tables.filter((table) => targets.has(table.id))
    );
    if (
        !validPlacementIdentities(
            result.placementGroups,
            tables
                .filter((t) => !targets.has(t.id))
                .flatMap((t) =>
                    t.businessDomain?.placementGroup
                        ? [t.businessDomain.placementGroup]
                        : []
                )
        )
    )
        throw new Error('Existing placement identity changed');
    const known = new Map(
        [
            ...catalog,
            ...businessDomainCatalog(
                tables.map((table) => table.businessDomain)
            ),
        ].map((domain) => [domain.id, domain])
    );
    const fixedColors = new Map(
        [...known.values()].map((domain) => [domain.id, domain.color])
    );
    const newDomainIds: string[] = [];
    for (const domain of result.domains) {
        const existing = known.get(domain.id);
        if (existing) {
            if (existing.name !== domain.name)
                throw new Error('Existing domain identity changed');
            continue;
        }
        if (
            [...known.values()].some(
                (item) =>
                    item.name.trim().toLowerCase() ===
                    domain.name.trim().toLowerCase()
            )
        )
            throw new Error('Duplicate domain name');
        newDomainIds.push(domain.id);
        // Placement needs domain identity; select colors once actual positions
        // are known so the closest existing groups receive greater priority.
        known.set(domain.id, { ...domain, color: '' });
    }
    const groupNames = new Map(
        placementGroups(result).map((g) => [g.id, g.name])
    );
    const assignments = new Map(
        result.assignments.map((item) => [item.tableId, item])
    );
    const fixed = tables.filter((table) => !targets.has(table.id));
    const placed = [...fixed];
    const occupied = fixed.map(box);
    const protectedRects: Rect[] = [...areas, ...notes].map(
        ({ x, y, width, height }) => ({ x, y, width, height })
    );
    const patches = new Map<string, DBTable>();
    for (const table of tables
        .filter((table) => targets.has(table.id))
        .sort((a, b) => a.id.localeCompare(b.id))) {
        const {
            domainId,
            placementGroupId: groupId,
            role,
            confidence,
            reason,
            layoutRole,
            anchorTableId,
        } = assignments.get(table.id)!;
        const domain = known.get(domainId)!;
        const neighbors = new Set(
            relationships.flatMap((rel) =>
                rel.sourceTableId === table.id
                    ? [rel.targetTableId]
                    : rel.targetTableId === table.id
                      ? [rel.sourceTableId]
                      : []
            )
        );
        const spatialId = placementGroupId(assignments.get(table.id)!);
        const members = placed.filter(
            (item) =>
                (item.businessDomain?.placementGroup?.id ??
                    item.businessDomain?.id) === spatialId
        );
        const related = members.filter((item) => neighbors.has(item.id));
        const connected = placed.filter((item) => neighbors.has(item.id));
        const anchors = (
            related.length
                ? related
                : members.length
                  ? members
                  : connected.length
                    ? connected
                    : placed
        ).map(box);
        const position = vacantPosition(
            getTableDimensions(table),
            anchors,
            occupied,
            protectedRects,
            spatialId
        );
        const updated: DBTable = {
            ...table,
            ...position,
            parentAreaId: null,
            color: role === 'taxonomy' ? taxonomyColor : domain.color,
            businessDomain: {
                ...domain,
                role,
                confidence,
                reason,
                layoutRole,
                anchorTableId,
                ...(groupId
                    ? {
                          placementGroup: {
                              id: groupId,
                              name: groupNames.get(groupId)!,
                          },
                      }
                    : {}),
            },
        };
        patches.set(table.id, updated);
        placed.push(updated);
        occupied.push(box(updated));
    }
    const colors = newDomainIds.length
        ? allocateDomainColors(newDomainIds, {
              fixed: fixedColors,
              neighbors: spatialDomainNeighbors(
                  placed
                      .filter((table) => table.businessDomain)
                      .map((table) => ({
                          ...box(table),
                          domainId: table.businessDomain!.id,
                      }))
              ),
          })
        : fixedColors;
    return tables.map((table) => {
        const patch = patches.get(table.id);
        if (!patch) return table;
        const domain = patch.businessDomain!;
        const color = colors.get(domain.id)!;
        return {
            ...patch,
            color: domain.role === 'taxonomy' ? taxonomyColor : color,
            businessDomain: { ...domain, color },
        };
    });
}
