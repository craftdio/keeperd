export const maxBusinessDomains: number;
export function validLayoutSemantics(
    assignments: {
        tableId: string;
        domainId: string;
        role: string;
        layoutRole?: string;
        anchorTableId?: string | null;
    }[]
): boolean;
