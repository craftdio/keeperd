export const maxBusinessDomains: number;
export function placementGroupId(item: {
    domainId: string;
    placementGroupId?: string;
}): string;
export function validLayoutSemantics(
    assignments: {
        tableId: string;
        domainId: string;
        placementGroupId?: string;
        role: string;
        layoutRole?: string;
        anchorTableId?: string | null;
    }[]
): boolean;
export function validPlacementIdentities(
    groups: { id: string; name: string }[] | undefined,
    existing: { id: string; name: string }[]
): boolean;
