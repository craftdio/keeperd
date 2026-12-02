// Shared by the provider boundary and browser. Old saved classifications may
// omit placement hints; new hints must never create cross-domain ownership.
export const maxBusinessDomains = 100;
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
                anchor.domainId !== item.domainId ||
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
