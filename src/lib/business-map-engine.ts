import { layoutBusinessDomains } from './business-map-domains';
import { measureBusinessMap } from './business-map-quality';
import type { ElkNode, ElkExtendedEdge } from 'elkjs';
import {
    arrangeDomainTables,
    validateClassification,
    placementGroups,
    placementGroupId,
} from './domain-layout';
import type { DomainClassification, DomainCluster } from './domain-layout';
import type { DBTable } from './domain/db-table';
import type { DBRelationship } from './domain/db-relationship';
import type { Area } from './domain/area';
import type { Note } from './domain/note';
import {
    businessTableDimensions,
    routingGeometry,
    routeFixedGeometry,
    routeKey,
} from './business-map-routing';
import type { BusinessRoute } from './business-map-routing';
import {
    allocateDomainColors,
    spatialDomainNeighbors,
    taxonomyColor,
} from './domain-colors';
export interface BusinessMapInput {
    tables: DBTable[];
    relationships: DBRelationship[];
    areas: Area[];
    notes: Note[];
    classification: DomainClassification;
    preserveAreas: boolean;
    previousLayout?: {
        classification: DomainClassification;
        clusters: DomainCluster[];
    };
}
export async function computeBusinessMap(
    input: BusinessMapInput,
    layout: (graph: ElkNode) => Promise<ElkNode>,
    progress?: (stage: string, done?: number, total?: number) => void
) {
    const classification = validateClassification(
        input.classification,
        input.tables
    );
    if (input.previousLayout) {
        const previous = validateClassification(
            input.previousLayout.classification,
            input.tables
        );
        const byId = new Map(previous.assignments.map((a) => [a.tableId, a]));
        const unchangedGeometry = classification.assignments.every((a) => {
            const old = byId.get(a.tableId)!;
            return (
                placementGroupId(a) === placementGroupId(old) &&
                a.layoutRole === old.layoutRole &&
                (a.anchorTableId ?? null) === (old.anchorTableId ?? null) &&
                (a.role === 'taxonomy') === (old.role === 'taxonomy')
            );
        });
        if (unchangedGeometry) {
            if (
                input.tables.some(
                    (t) => !Number.isFinite(t.x) || !Number.isFinite(t.y)
                )
            )
                throw new Error('Invalid current preview');
            const ids = new Set(classification.domains.map((d) => d.id));
            const fixed = new Map(
                input.tables.flatMap((t) =>
                    t.businessDomain &&
                    ids.has(t.businessDomain.id) &&
                    t.businessDomain.role !== 'taxonomy'
                        ? [[t.businessDomain.id, t.color] as const]
                        : []
                )
            );
            const colors = allocateDomainColors([...ids], { fixed });
            const assignments = new Map(
                classification.assignments.map((a) => [a.tableId, a])
            );
            const tables = input.tables.map((t) => ({
                ...t,
                color:
                    assignments.get(t.id)!.role === 'taxonomy'
                        ? taxonomyColor
                        : colors.get(assignments.get(t.id)!.domainId)!,
            }));
            const geometry = routingGeometry(
                tables,
                input.relationships,
                input.notes
            );
            const routes = routeFixedGeometry(geometry);
            const names = new Map(
                placementGroups(classification).map((g) => [g.id, g.name])
            );
            progress?.('ready', tables.length, tables.length);
            return {
                tables,
                colors: [...colors] as [string, string][],
                clusters: input.previousLayout.clusters.map((c) => ({
                    ...c,
                    name: names.get(c.id),
                })),
                geometry,
                routes,
                classification,
            };
        }
    }
    const baseline = arrangeDomainTables({ ...input, classification });
    const byId = new Map(input.tables.map((t) => [t.id, t]));
    const fieldIds = new Map(
        input.tables.map((t) => [t.id, new Set(t.fields.map((f) => f.id))])
    );
    const validRelationships = input.relationships
        .filter(
            (r) =>
                fieldIds.get(r.sourceTableId)?.has(r.sourceFieldId) &&
                fieldIds.get(r.targetTableId)?.has(r.targetFieldId)
        )
        .sort((a, b) => a.id.localeCompare(b.id));
    const assignments = new Map(
        classification.assignments.map((a) => [a.tableId, a])
    );
    const movable = new Set(baseline.clusters.flatMap((c) => c.tableIds));
    const sorted = [...movable].sort(),
        internal = new Map(sorted.map((id, i) => [id, `t${i}`]));
    const reversed = new Map([...internal].map(([id, key]) => [key, id]));
    const groups = placementGroups(classification)
        .slice()
        .sort((a, b) => a.id.localeCompare(b.id))
        .filter((d) =>
            sorted.some((id) => placementGroupId(assignments.get(id)!) === d.id)
        );
    const groupIds = new Map(groups.map((d, i) => [d.id, `d${i}`]));
    const graph: ElkNode = {
        id: 'business-map',
        children: groups.map((d) => ({
            id: groupIds.get(d.id)!,
            children: sorted
                .filter((id) => placementGroupId(assignments.get(id)!) === d.id)
                .map((id) => ({
                    id: internal.get(id)!,
                    ...businessTableDimensions(byId.get(id)!),
                })),
        })),
        edges: [],
    };
    const linked = new Set<string>();
    const add = (source: string, target: string) => {
        const key = JSON.stringify([source, target]);
        if (linked.has(key)) return;
        linked.add(key);
        graph.edges!.push({
            id: `e${graph.edges!.length}`,
            sources: [internal.get(source)!],
            targets: [internal.get(target)!],
        } as ElkExtendedEdge);
    };
    for (const rel of validRelationships
        .slice()
        .sort((a, b) => a.id.localeCompare(b.id))) {
        if (
            !internal.has(rel.sourceTableId) ||
            !internal.has(rel.targetTableId)
        )
            continue;
        const source = assignments.get(rel.sourceTableId)!,
            target = assignments.get(rel.targetTableId)!;
        if (source.role === 'taxonomy' || target.role === 'taxonomy') continue;
        const same = placementGroupId(source) === placementGroupId(target);
        if (same && target.anchorTableId === source.tableId)
            add(source.tableId, target.tableId);
        else if (same && source.anchorTableId === target.tableId)
            add(target.tableId, source.tableId);
        else if (
            same &&
            source.layoutRole === 'root' &&
            target.layoutRole !== 'root'
        )
            add(source.tableId, target.tableId);
        else if (
            same &&
            target.layoutRole === 'root' &&
            source.layoutRole !== 'root'
        )
            add(target.tableId, source.tableId);
        else if (
            !(
                same &&
                source.layoutRole === 'root' &&
                target.layoutRole === 'root'
            )
        )
            add(target.tableId, source.tableId);
    }
    for (const a of classification.assignments)
        if (
            a.anchorTableId &&
            internal.has(a.tableId) &&
            internal.has(a.anchorTableId)
        )
            add(a.anchorTableId, a.tableId);
    progress?.('layout', 0, groups.length * 5);
    const links = validRelationships.flatMap((r) => {
        const source = groupIds.get(
                assignments.has(r.sourceTableId)
                    ? placementGroupId(assignments.get(r.sourceTableId)!)
                    : ''
            ),
            target = groupIds.get(
                assignments.has(r.targetTableId)
                    ? placementGroupId(assignments.get(r.targetTableId)!)
                    : ''
            );
        return source && target
            ? [
                  {
                      source,
                      target,
                      sourceTable: internal.get(r.sourceTableId),
                      targetTable: internal.get(r.targetTableId),
                      weak:
                          assignments.get(r.sourceTableId)?.role ===
                              'taxonomy' ||
                          assignments.get(r.targetTableId)?.role === 'taxonomy',
                  },
              ]
            : [];
    });
    const qualityLinks = validRelationships.flatMap((r) => {
        const source = internal.get(r.sourceTableId),
            target = internal.get(r.targetTableId);
        return source && target
            ? [
                  {
                      id: r.id,
                      source,
                      target,
                      weight:
                          assignments.get(r.sourceTableId)?.role ===
                              'taxonomy' ||
                          assignments.get(r.targetTableId)?.role === 'taxonomy'
                              ? 0.25
                              : 1,
                  },
              ]
            : [];
    });
    const offset = {
        x: Math.min(...baseline.clusters.map((c) => c.x), 100000000),
        y: 100,
    };
    const candidateRoutes = new Map<
        ElkNode[],
        { key: string; routes: BusinessRoute[] }
    >();
    const planned = movable.size
        ? await layoutBusinessDomains(
              graph,
              links,
              layout,
              (done, total) => progress?.('layout', done, total),
              new Map(
                  sorted.map((id) => [
                      internal.get(id)!,
                      {
                          root: assignments.get(id)?.layoutRole === 'root',
                          anchor:
                              internal.get(
                                  assignments.get(id)?.anchorTableId ?? ''
                              ) ?? null,
                      },
                  ])
              ),
              qualityLinks,
              (candidateGroups, index, total) => {
                  const positions = new Map(
                      candidateGroups.flatMap((g) =>
                          (g.children ?? []).map(
                              (n) =>
                                  [
                                      reversed.get(n.id)!,
                                      { x: g.x! + n.x!, y: g.y! + n.y! },
                                  ] as const
                          )
                      )
                  );
                  const candidateTables = baseline.tables.map((t) => {
                      const p = positions.get(t.id);
                      return p
                          ? { ...t, x: p.x + offset.x, y: p.y + offset.y }
                          : t;
                  });
                  const geometry = routingGeometry(
                      candidateTables,
                      validRelationships,
                      input.notes
                  );
                  const routes = routeFixedGeometry(geometry, (done, count) =>
                      progress?.('routing', index * count + done, total * count)
                  );
                  candidateRoutes.set(candidateGroups, {
                      key: routeKey(geometry),
                      routes,
                  });
                  const quality = measureBusinessMap(
                      candidateGroups,
                      qualityLinks,
                      1.6,
                      new Map(
                          routes.map((r) => [
                              r.id,
                              r.points.map((p) => ({
                                  x: p.x - offset.x,
                                  y: p.y - offset.y,
                              })),
                          ])
                      )
                  );
                  return {
                      ...quality,
                      score:
                          quality.score +
                          routes.filter((r) => r.obstructed).length * 1000000,
                  };
              },
              input.tables.length > 250 || validRelationships.length > 1200
                  ? 1
                  : 3
          )
        : undefined;
    const output = planned ?? graph;
    const positions = new Map<string, { x: number; y: number }>(),
        clusters: DomainCluster[] = [];
    const visit = (node: ElkNode, parent: { x: number; y: number }) => {
        const x = parent.x + (node.x ?? 0),
            y = parent.y + (node.y ?? 0),
            id = reversed.get(node.id);
        if (id) {
            if (!Number.isFinite(node.x) || !Number.isFinite(node.y))
                throw new Error('Invalid table coordinates');
            if (positions.has(id)) throw new Error('Duplicate layout table');
            positions.set(id, { x, y });
        }
        for (const child of node.children ?? []) visit(child, { x, y });
    };
    for (const group of output.children ?? []) {
        const d = groups.find((d) => groupIds.get(d.id) === group.id);
        if (!d) throw new Error('Unknown layout group');
        visit(group, offset);
        clusters.push({
            id: d.id,
            name: d.name,
            x: offset.x + (group.x ?? 0),
            y: offset.y + (group.y ?? 0),
            width: group.width ?? 0,
            height: group.height ?? 0,
            tableIds: sorted.filter(
                (id) => placementGroupId(assignments.get(id)!) === d.id
            ),
        });
    }
    if (
        positions.size !== movable.size ||
        [...movable].some((id) => !positions.has(id))
    )
        throw new Error('Incomplete layout coverage');
    let tables = baseline.tables.map((t) =>
        positions.has(t.id) ? { ...t, ...positions.get(t.id)! } : t
    );
    if (
        new Set(tables.map((t) => t.id)).size !== input.tables.length ||
        tables.some((t) => !Number.isFinite(t.x) || !Number.isFinite(t.y))
    )
        throw new Error('Invalid layout coverage');
    const colors = allocateDomainColors(
        classification.domains.map((d) => d.id),
        {
            neighbors: spatialDomainNeighbors(
                tables.map((t) => ({
                    ...businessTableDimensions(t),
                    x: t.x,
                    y: t.y,
                    domainId: assignments.get(t.id)!.domainId,
                }))
            ),
        }
    );
    tables = tables.map((t) => ({
        ...t,
        color:
            assignments.get(t.id)!.role === 'taxonomy'
                ? taxonomyColor
                : colors.get(assignments.get(t.id)!.domainId)!,
    }));
    const geometry = routingGeometry(tables, validRelationships, input.notes);
    const cached = output.children && candidateRoutes.get(output.children);
    if (!cached) progress?.('routing', 0, geometry.edges.length);
    const routes =
        cached?.key === routeKey(geometry)
            ? cached.routes
            : routeFixedGeometry(geometry, (done, total) =>
                  progress?.('routing', done, total)
              );
    if (
        routes.length !== geometry.edges.length ||
        new Set(routes.map((r) => r.id)).size !== geometry.edges.length
    )
        throw new Error('Incomplete relationship coverage');
    progress?.('ready', tables.length, tables.length);
    return {
        tables,
        clusters,
        colors: [...colors] as [string, string][],
        routes,
        geometry,
        classification,
        ...(planned
            ? {
                  quality: planned.businessQuality,
                  candidates: planned.businessCandidates,
              }
            : {}),
    };
}
