import { z } from 'zod';
import type { AIConnectionId, AISelection } from './ai-connections';
import type { DBTable } from './domain/db-table';
import { getTableDimensions } from './domain/db-table';
import type { DBRelationship } from './domain/db-relationship';
import type { Area } from './domain/area';
import type { Note } from './domain/note';
import {
    allocateDomainColors,
    spatialDomainNeighbors,
    taxonomyColor,
} from './domain-colors';
import { findContainingArea } from './utils/area-utils';
import { placeBusinessGraph } from './business-map-layout';
import {
    validLayoutSemantics,
    maxBusinessDomains,
} from '../../tools/local-erd/domain-layout-semantics.js';
import type { DomainModel } from './domain/domain-model';
import type { BusinessDomainSummary } from './domain/business-domain';

export { taxonomyColor };
export const maxDomainRequestBytes = 2 * 1024 * 1024;
const namedGroup = z.object({
    id: z.string().min(1).max(100),
    name: z.string().min(1).max(120),
});
export const domainClassificationSchema = z.object({
    model: z.string(),
    guidanceStatus: z.enum(['not_provided', 'applied', 'ignored']).optional(),
    domains: z
        .array(z.object({ id: z.string().min(1), name: z.string().min(1) }))
        .min(1)
        .max(maxBusinessDomains),
    placementGroups: z
        .array(namedGroup)
        .min(1)
        .max(maxBusinessDomains)
        .optional(),
    assignments: z.array(
        z.object({
            tableId: z.string(),
            domainId: z.string(),
            placementGroupId: z.string().min(1).max(100).optional(),
            role: z.enum(['core', 'association', 'taxonomy']),
            confidence: z.enum(['high', 'medium', 'low']),
            reason: z.string(),
            layoutRole: z
                .enum(['root', 'detail', 'history', 'reference', 'bridge'])
                .optional(),
            anchorTableId: z.string().nullable().optional(),
        })
    ),
});
export type DomainClassification = z.infer<typeof domainClassificationSchema>;

export function validateClassification(
    value: unknown,
    tables: DBTable[]
): DomainClassification {
    const result = domainClassificationSchema.parse(value);
    const ids = new Set(tables.map((table) => table.id));
    const domains = new Set(result.domains.map((domain) => domain.id));
    const used = new Set<string>();
    const groups = new Set(placementGroups(result).map((g) => g.id));
    const usedGroups = new Set<string>();
    if (groups.size !== placementGroups(result).length)
        throw new Error('Duplicate placement group');
    if (
        domains.size !== result.domains.length ||
        result.assignments.length !== tables.length
    )
        throw new Error('Invalid domain coverage');
    for (const item of result.assignments) {
        if (!ids.delete(item.tableId) || !domains.has(item.domainId))
            throw new Error('Invalid table assignment');
        used.add(item.domainId);
        if (!groups.has(placementGroupId(item)))
            throw new Error('Invalid placement group');
        usedGroups.add(placementGroupId(item));
    }
    if (
        ids.size ||
        used.size !== domains.size ||
        usedGroups.size !== groups.size ||
        !validLayoutSemantics(result.assignments)
    )
        throw new Error('Incomplete domain coverage');
    return result;
}

// Legacy classifications use their color domain as the spatial group.
export const placementGroupId = (assignment: {
    domainId: string;
    placementGroupId?: string;
}) => assignment.placementGroupId ?? assignment.domainId;
export const placementGroups = (result: DomainClassification) =>
    result.placementGroups ?? result.domains;

export function domainColors(
    result: DomainClassification
): Map<string, string> {
    return allocateDomainColors(
        [...result.domains]
            .filter((domain) =>
                result.assignments.some((item) => item.domainId === domain.id)
            )
            .sort((a, b) => a.id.localeCompare(b.id))
            .map((domain) => domain.id)
    );
}

export function domainSchemaInput(
    tables: DBTable[],
    relationships: DBRelationship[],
    areas: Area[],
    guidance: string,
    language: string,
    includeComments = true
) {
    const fieldsByTable = new Map(
        tables.map((table) => [
            table.id,
            new Set(table.fields.map((field) => field.id)),
        ])
    );
    return {
        tables: tables.map((table) => ({
            id: table.id,
            name: table.name,
            schema: table.schema,
            comments: includeComments
                ? table.comments?.slice(0, 4000)
                : undefined,
            fields: table.fields.map((field) => ({
                id: field.id,
                name: field.name,
                type: field.type.name,
                primaryKey: field.primaryKey,
                comments: includeComments
                    ? field.comments?.slice(0, 4000)
                    : undefined,
            })),
        })),
        relationships: relationships
            .filter(
                (rel) =>
                    fieldsByTable
                        .get(rel.sourceTableId)
                        ?.has(rel.sourceFieldId) &&
                    fieldsByTable.get(rel.targetTableId)?.has(rel.targetFieldId)
            )
            .map(
                ({
                    sourceTableId,
                    sourceFieldId,
                    targetTableId,
                    targetFieldId,
                }) => ({
                    sourceTableId,
                    sourceFieldId,
                    targetTableId,
                    targetFieldId,
                })
            ),
        areas: areas.map((area) => ({
            name: area.name,
            tableIds: tables
                .filter(
                    (table) =>
                        table.parentAreaId === area.id ||
                        findContainingArea(table, [area])
                )
                .map((table) => table.id),
        })),
        guidance,
        language,
    };
}

// A compact view of the actual map, separate from the authoritative schema.
// Never spread the full diagram or arbitrary metadata into an AI request.
export function domainLayoutSnapshot(
    tables: DBTable[],
    source: 'diagram' | 'preview'
) {
    const ids = new Set(tables.map((table) => table.id));
    return {
        source,
        tables: tables.map((table) => ({
            tableId: table.id,
            x: table.x,
            y: table.y,
            ...getTableDimensions(table),
            color: table.color,
            ...(table.businessDomain
                ? {
                      domain: {
                          id: table.businessDomain.id,
                          name: table.businessDomain.name,
                      },
                      placementGroup: table.businessDomain.placementGroup,
                      role: table.businessDomain.role,
                      layoutRole: table.businessDomain.layoutRole,
                      anchorTableId:
                          table.businessDomain.anchorTableId &&
                          ids.has(table.businessDomain.anchorTableId) &&
                          table.businessDomain.anchorTableId !== table.id
                              ? table.businessDomain.anchorTableId
                              : null,
                  }
                : {}),
        })),
    };
}

export function serializeDomainSchemaInput(
    input: ReturnType<typeof domainSchemaInput> & {
        model?: DomainModel;
        connection?: AIConnectionId;
        contextCheck?: AISelection;
        currentLayout?: ReturnType<typeof domainLayoutSnapshot>;
        refinement?: {
            sessionId: string;
            instructions: string[];
            previousResult: DomainClassification;
        };
        mode?: 'incremental';
        targetTableIds?: string[];
        knownDomains?: BusinessDomainSummary[];
        existingAssignments?: {
            tableId: string;
            domainId: string;
            placementGroup?: { id: string; name: string };
        }[];
    }
) {
    const body = JSON.stringify(input);
    if (
        input.tables.length > 1000 ||
        new TextEncoder().encode(body).byteLength > maxDomainRequestBytes
    )
        throw new Error('AI_LAYOUT_TOO_LARGE');
    return body;
}

// Detect changes while an asynchronous classification/preview is open. The key
// deliberately includes layout too, so Apply never silently replaces newer work.
export function domainLayoutFingerprint(
    tables: DBTable[],
    relationships: DBRelationship[],
    areas: Area[],
    notes: Note[]
) {
    return JSON.stringify({ tables, relationships, areas, notes });
}

export interface DomainCluster {
    id: string;
    name?: string;
    x: number;
    y: number;
    width: number;
    height: number;
    tableIds: string[];
}

export function arrangeDomainTables({
    tables,
    relationships,
    areas = [],
    notes = [],
    classification,
    preserveAreas = true,
}: {
    tables: DBTable[];
    relationships: DBRelationship[];
    areas?: Area[];
    notes?: Note[];
    classification: DomainClassification;
    preserveAreas?: boolean;
}): {
    tables: DBTable[];
    clusters: DomainCluster[];
    colors: Map<string, string>;
} {
    const result = validateClassification(classification, tables);
    const assignments = new Map(
        result.assignments.map((item) => [item.tableId, item])
    );
    const areaIds = new Set(areas.map((area) => area.id));
    const pinned = new Set(
        tables
            .filter(
                (table) =>
                    preserveAreas &&
                    ((table.parentAreaId && areaIds.has(table.parentAreaId)) ||
                        findContainingArea(table, areas))
            )
            .map((table) => table.id)
    );
    const byId = new Map(tables.map((table) => [table.id, table]));
    const groups = new Map(
        placementGroups(result).map((domain) => [
            domain.id,
            tables.filter(
                (table) =>
                    !pinned.has(table.id) &&
                    placementGroupId(assignments.get(table.id)!) === domain.id
            ),
        ])
    );
    const activeGroups = [...groups].filter(([, members]) => members.length);
    const links = relationships.filter(
        (rel) => byId.has(rel.sourceTableId) && byId.has(rel.targetTableId)
    );
    const blocks = activeGroups.map(([id, members]) => {
        const memberIds = new Set(members.map((table) => table.id));
        const positions = placeBusinessGraph(
            members.map((table) => {
                const item = assignments.get(table.id)!;
                return {
                    id: table.id,
                    ...getTableDimensions(table),
                    root: item.layoutRole === 'root',
                    anchor:
                        item.anchorTableId && memberIds.has(item.anchorTableId)
                            ? item.anchorTableId
                            : null,
                };
            }),
            links
                .filter(
                    (rel) =>
                        memberIds.has(rel.sourceTableId) &&
                        memberIds.has(rel.targetTableId)
                )
                .map((rel) => ({
                    source: rel.sourceTableId,
                    target: rel.targetTableId,
                    weight: [rel.sourceTableId, rel.targetTableId].some(
                        (id) => assignments.get(id)!.role === 'taxonomy'
                    )
                        ? 0.15
                        : 1,
                })),
            80
        );
        return {
            id,
            positions,
            width:
                Math.max(...[...positions.values()].map((p) => p.x + p.width)) +
                60,
            height:
                Math.max(
                    ...[...positions.values()].map((p) => p.y + p.height)
                ) + 80,
            tableIds: [...positions.keys()],
        };
    });
    // Keep all pre-existing Areas and notes clear, even when detaching members.
    const startX = Math.max(
        100,
        ...areas.map((area) => area.x + area.width + 220),
        ...notes.map((note) => note.x + note.width + 220),
        ...tables
            .filter((table) => pinned.has(table.id))
            .map((table) => table.x + getTableDimensions(table).width + 220)
    );
    const groupedEdges = new Map<
        string,
        { source: string; target: string; weight: number }
    >();
    for (const rel of links) {
        const source = assignments.get(rel.sourceTableId)!;
        const target = assignments.get(rel.targetTableId)!;
        if (placementGroupId(source) === placementGroupId(target)) continue;
        const pair = [
            placementGroupId(source),
            placementGroupId(target),
        ].sort();
        const key = JSON.stringify(pair);
        const edge = groupedEdges.get(key) ?? {
            source: pair[0],
            target: pair[1],
            weight: 0,
        };
        // Shared vocabularies are weak placement evidence, not ownership hubs.
        edge.weight +=
            source.role === 'taxonomy' || target.role === 'taxonomy' ? 1 : 10;
        groupedEdges.set(key, edge);
    }
    const blockPositions = placeBusinessGraph(
        blocks,
        [...groupedEdges.values()].map((edge) => ({
            ...edge,
            weight: edge.weight / 10,
        })),
        112
    );
    const positions = new Map<string, { x: number; y: number }>();
    const clusters = blocks.map((block) => {
        const position = blockPositions.get(block.id)!;
        const x = startX + position.x,
            y = 100 + position.y;
        for (const [id, p] of block.positions)
            positions.set(id, { x: x + p.x + 30, y: y + p.y + 50 });
        return {
            id: block.id,
            name: placementGroups(result).find((g) => g.id === block.id)?.name,
            x,
            y,
            width: block.width,
            height: block.height,
            tableIds: block.tableIds,
        };
    });
    const positioned = tables.map((table) => {
        const position = positions.get(table.id);
        return position ? { ...table, ...position, parentAreaId: null } : table;
    });
    const colors = allocateDomainColors(
        result.domains.map((domain) => domain.id),
        {
            neighbors: spatialDomainNeighbors(
                positioned.map((table) => ({
                    x: table.x,
                    y: table.y,
                    ...getTableDimensions(table),
                    domainId: assignments.get(table.id)!.domainId,
                }))
            ),
        }
    );
    return {
        clusters,
        colors,
        tables: positioned.map((table) => {
            const item = assignments.get(table.id)!;
            return {
                ...table,
                color:
                    item.role === 'taxonomy'
                        ? taxonomyColor
                        : colors.get(item.domainId)!,
            };
        }),
    };
}
