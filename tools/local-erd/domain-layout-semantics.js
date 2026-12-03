// Shared by the provider boundary and browser. Old saved classifications may
// omit placement hints. Anchors are spatial hints, never database ownership.
export const maxBusinessDomains = 100;
export const placementGroupId = (item) =>
    item.placementGroupId ?? item.domainId;
export function validLayoutSemantics(assignments) {
    const byId = new Map(assignments.map((item) => [item.tableId, item]));
    for (const item of assignments) {
        if (
            item.layoutRole !== undefined &&
            !['root', 'detail', 'history', 'reference', 'bridge'].includes(
                item.layoutRole
            )
        )
            return false;
        if (
            item.layoutRole !== undefined &&
            item.role === 'taxonomy' &&
            item.layoutRole !== 'reference'
        )
            return false;
        if (item.anchorTableId != null) {
            const anchor = byId.get(item.anchorTableId);
            if (
                typeof item.anchorTableId !== 'string' ||
                !anchor ||
                placementGroupId(anchor) !== placementGroupId(item) ||
                item.layoutRole === 'root'
            )
                return false;
            const seen = new Set([item.tableId]);
            let current = anchor;
            while (current) {
                if (seen.has(current.tableId)) return false;
                seen.add(current.tableId);
                current = byId.get(current.anchorTableId);
            }
        }
    }
    return true;
}

// Reusing a spatial identity must not silently rename/split a saved topic.
export function validPlacementIdentities(groups, existing) {
    if (!groups) return true;
    const known = new Map();
    for (const group of existing) {
        if (known.has(group.id) && known.get(group.id) !== group.name)
            return false;
        known.set(group.id, group.name);
    }
    return groups.every(
        (g) =>
            (!known.has(g.id) || known.get(g.id) === g.name) &&
            ![...known].some(
                ([id, name]) =>
                    id !== g.id &&
                    name.trim().toLowerCase() === g.name.trim().toLowerCase()
            )
    );
}
