import { z } from 'zod';

export const businessDomainSchema = z.object({
    id: z.string().min(1).max(100),
    name: z.string().min(1).max(120),
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
    role: z.enum(['core', 'association', 'taxonomy']),
    confidence: z.enum(['high', 'medium', 'low']),
    reason: z.string().max(1000),
    layoutRole: z
        .enum(['root', 'detail', 'history', 'reference', 'bridge'])
        .optional(),
    anchorTableId: z.string().nullable().optional(),
    placementGroup: z
        .object({
            id: z.string().min(1).max(100),
            name: z.string().min(1).max(120),
        })
        .optional(),
});
export type BusinessDomain = z.infer<typeof businessDomainSchema>;
export type BusinessDomainSummary = Pick<
    BusinessDomain,
    'id' | 'name' | 'color'
>;
export interface DomainLayoutScope {
    key: string;
    managed: boolean;
    domains: BusinessDomainSummary[];
    pendingTableIds?: string[];
    // Proven user edits/imported layouts survive automatic classification.
    preserveLayout?: boolean;
    initialized?: boolean;
}

// Includes assignments retained for tables absent from the current branch.
export function businessDomainCatalog(
    values: Iterable<unknown>
): BusinessDomainSummary[] {
    const domains = new Map<string, BusinessDomainSummary>();
    for (const value of values) {
        const parsed = businessDomainSchema.safeParse(value);
        if (!parsed.success || domains.has(parsed.data.id)) continue;
        const { id, name, color } = parsed.data;
        domains.set(id, { id, name, color });
    }
    return [...domains.values()].sort((a, b) => a.id.localeCompare(b.id));
}
