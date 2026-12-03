import type { ElkNode, ElkExtendedEdge } from 'elkjs';
import { layoutBusinessBranches } from './business-map-branches';
import type {
    BusinessOwnership,
    GatewayDirections,
} from './business-map-branches';
import { placeBusinessGraph } from './business-map-layout';
import { businessMapBounds, measureBusinessMap } from './business-map-quality';
import type {
    MapQualityLink,
    BusinessMapQuality,
} from './business-map-quality';
export interface BusinessDomainLink {
    source: string;
    target: string;
    weak: boolean;
    sourceTable?: string;
    targetTable?: string;
}
interface Candidate {
    id: string;
    groups: ElkNode[];
    quality: BusinessMapQuality;
}
const center = (g: ElkNode) => ({
    x: g.x! + g.width! / 2,
    y: g.y! + g.height! / 2,
});
function normalize(groups: ElkNode[]): ElkNode[] {
    if (
        groups.some(
            (g) =>
                !Number.isFinite(g.x) ||
                !Number.isFinite(g.y) ||
                !Number.isFinite(g.width) ||
                !Number.isFinite(g.height)
        )
    )
        throw new Error('Invalid domain coordinates');
    const minX = Math.min(0, ...groups.map((g) => g.x!)),
        minY = Math.min(0, ...groups.map((g) => g.y!));
    return groups.map((g) => ({
        ...g,
        x: Math.round(g.x! - minX),
        y: Math.round(g.y! - minY),
    }));
}
function gatewayDirections(
    groups: ElkNode[],
    links: BusinessDomainLink[]
): GatewayDirections {
    const byId = new Map(groups.map((g) => [g.id, g])),
        directions = new Map<string, { x: number; y: number }>();
    for (const e of links) {
        if (e.source === e.target || !e.sourceTable || !e.targetTable) continue;
        const a = byId.get(e.source),
            b = byId.get(e.target);
        if (!a || !b) continue;
        const p = center(a),
            q = center(b),
            length = Math.hypot(q.x - p.x, q.y - p.y);
        if (!length) continue;
        for (const [id, sign] of [
            [e.sourceTable, 1],
            [e.targetTable, -1],
        ] as const) {
            const old = directions.get(id) ?? { x: 0, y: 0 },
                weight = (e.weak ? 0.25 : 1) * sign;
            directions.set(id, {
                x: old.x + ((q.x - p.x) / length) * weight,
                y: old.y + ((q.y - p.y) / length) * weight,
            });
        }
    }
    return directions;
}
// Islands have no declared cross-domain FK. Pack them as a compact peripheral
// component; do not invent ownership or draw semantic links to connect them.
function compactIslands(
    groups: ElkNode[],
    links: BusinessDomainLink[]
): ElkNode[] | undefined {
    const connected = new Set(
        links
            .filter((e) => e.source !== e.target)
            .flatMap((e) => [e.source, e.target])
    );
    const islands = groups.filter((g) => !connected.has(g.id)),
        main = groups.filter((g) => connected.has(g.id));
    if (islands.length < 2) return;
    const packed = placeBusinessGraph(
        islands.map((g) => ({ id: g.id, width: g.width!, height: g.height! })),
        [],
        96,
        { aspectRatio: 1.6 }
    );
    const islandGroups = islands.map((g) => ({
        ...g,
        x: packed.get(g.id)!.x,
        y: packed.get(g.id)!.y,
    }));
    if (!main.length) return normalize(islandGroups);
    const frame = businessMapBounds(
            main.map((g) => ({
                x: g.x!,
                y: g.y!,
                width: g.width!,
                height: g.height!,
            }))
        ),
        cloud = businessMapBounds(
            islandGroups.map((g) => ({
                x: g.x!,
                y: g.y!,
                width: g.width!,
                height: g.height!,
            }))
        );
    const cx = frame.x + (frame.width - cloud.width) / 2,
        cy = frame.y + (frame.height - cloud.height) / 2;
    const offsets = [
        { x: frame.x + frame.width + 112, y: cy },
        { x: frame.x - cloud.width - 112, y: cy },
        { x: cx, y: frame.y + frame.height + 112 },
        { x: cx, y: frame.y - cloud.height - 112 },
    ];
    let best: ElkNode[] | undefined,
        bestCost = Infinity;
    for (const offset of offsets) {
        const next = [
            ...main,
            ...islandGroups.map((g) => ({
                ...g,
                x: g.x! + offset.x - cloud.x,
                y: g.y! + offset.y - cloud.y,
            })),
        ];
        const b = businessMapBounds(
            next.map((g) => ({
                x: g.x!,
                y: g.y!,
                width: g.width!,
                height: g.height!,
            }))
        );
        const cost =
            Math.abs(Math.log(b.width / b.height / 1.6)) +
            Math.log(b.width * b.height) / 4;
        if (cost < bestCost) {
            bestCost = cost;
            best = next;
        }
    }
    return best ? normalize(best) : undefined;
}
export async function layoutBusinessDomains(
    graph: ElkNode,
    links: BusinessDomainLink[],
    layout: (graph: ElkNode) => Promise<ElkNode>,
    progress?: (done: number, total: number) => void,
    ownership: ReadonlyMap<string, BusinessOwnership> = new Map(),
    qualityLinks: MapQualityLink[] = [],
    evaluateRoutes?: (
        groups: ElkNode[],
        index: number,
        total: number
    ) => BusinessMapQuality,
    routeBudget = 3
): Promise<
    ElkNode & {
        businessQuality: BusinessMapQuality;
        businessCandidates: { id: string; quality: BusinessMapQuality }[];
    }
> {
    const specs = graph.children ?? [],
        localEdges = new Map(
            specs.map((g) => {
                const ids = new Set(g.children?.map((n) => n.id));
                return [
                    g.id,
                    (graph.edges ?? []).filter(
                        (e) =>
                            e.sources.every((id) => ids.has(id)) &&
                            e.targets.every((id) => ids.has(id))
                    ),
                ];
            })
        );
    let arranged = 0;
    const arrange = (directions?: GatewayDirections) =>
        specs.map((g) => {
            const result = layoutBusinessBranches(
                g,
                ownership,
                localEdges.get(g.id)!,
                directions
            );
            progress?.(++arranged, specs.length * 5);
            return result;
        });
    const initial = arrange(),
        byId = new Map(initial.map((g) => [g.id, g]));
    const aggregate = new Map<string, BusinessDomainLink>();
    for (const e of links) {
        if (e.source === e.target) continue;
        const [source, target] = [e.source, e.target].sort(),
            key = JSON.stringify([source, target]);
        aggregate.set(key, {
            source,
            target,
            weak: e.weak && (aggregate.get(key)?.weak ?? true),
        });
    }
    const edges: ElkExtendedEdge[] = [...aggregate]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([, e], i) => {
            const a = byId.get(e.source)!,
                b = byId.get(e.target)!;
            return {
                id: `domain-${i}`,
                sources: [e.source],
                targets: [e.target],
                layoutOptions: {
                    'elk.stress.desiredEdgeLength': String(
                        (Math.hypot(a.width!, a.height!) / 2 +
                            Math.hypot(b.width!, b.height!) / 2 +
                            112) *
                            (e.weak ? 1.35 : 1)
                    ),
                },
            };
        });
    const positioned = await layout({
        id: 'business-relations',
        layoutOptions: {
            'elk.algorithm': 'stress',
            'elk.stress.iterationLimit': '200',
            'elk.stress.desiredEdgeLength': '1200',
            'elk.randomSeed': '1',
            'elk.aspectRatio': '1.6',
            'elk.spacing.componentComponent': '112',
        },
        children: initial.map((g) => ({
            id: g.id,
            width: g.width,
            height: g.height,
        })),
        edges,
    });
    const validatePositions = (result: ElkNode, groups: ElkNode[]) => {
        const byId = new Map(groups.map((g) => [g.id, g]));
        if (
            result.children?.length !== groups.length ||
            new Set(result.children.map((g) => g.id)).size !== groups.length
        )
            throw new Error('Incomplete layout coverage');
        return normalize(
            result.children.map((n) => {
                const g = byId.get(n.id);
                if (!g) throw new Error('Unknown domain placement');
                return { ...g, x: n.x, y: n.y };
            })
        );
    };
    const separate = async (groups: ElkNode[]) =>
        validatePositions(
            await layout({
                id: 'domain-spacing',
                layoutOptions: {
                    'elk.algorithm': 'sporeOverlap',
                    'elk.spacing.nodeNode': '96',
                    'elk.randomSeed': '1',
                },
                children: groups.map((g) => ({
                    id: g.id,
                    x: g.x,
                    y: g.y,
                    width: g.width,
                    height: g.height,
                })),
                edges,
            }),
            groups
        );
    let current = await separate(validatePositions(positioned, initial));
    const candidates: Candidate[] = [];
    const add = (id: string, groups: ElkNode[]) => {
        const quality = measureBusinessMap(groups, qualityLinks);
        if (Number.isFinite(quality.score))
            candidates.push({ id, groups, quality });
        const compact = compactIslands(groups, links);
        if (compact) {
            const quality = measureBusinessMap(compact, qualityLinks);
            if (Number.isFinite(quality.score))
                candidates.push({
                    id: `${id}-islands`,
                    groups: compact,
                    quality,
                });
        }
    };
    add('branches', current);
    // Stress distances use group diagonals and can leave large empty corridors
    // around tall groups. Also evaluate a compact contact placement against the
    // same real FK routing/quality checks instead of accepting those gaps.
    const contact = placeBusinessGraph(
        current.map((g) => ({ id: g.id, width: g.width!, height: g.height! })),
        [...aggregate.values()].map((e) => ({
            ...e,
            weight: e.weak ? 0.25 : 1,
        })),
        96,
        { aspectRatio: 1.6 }
    );
    const contactGroups = current.map((g) => ({
        ...g,
        x: contact.get(g.id)!.x,
        y: contact.get(g.id)!.y,
    }));
    const contactById = new Map(contactGroups.map((g) => [g.id, g]));
    add(
        'contact',
        await separate(
            arrange(gatewayDirections(contactGroups, links)).map((g) => {
                const p = center(contactById.get(g.id)!);
                return { ...g, x: p.x - g.width! / 2, y: p.y - g.height! / 2 };
            })
        )
    );
    // Two bounded feedback passes: gateways follow actual neighboring domains;
    // changed domain envelopes then push their neighbors apart again.
    for (let pass = 1; pass <= 2; pass++) {
        const previous = new Map(current.map((g) => [g.id, g]));
        current = await separate(
            arrange(gatewayDirections(current, links)).map((g) => {
                const c = center(previous.get(g.id)!);
                return { ...g, x: c.x - g.width! / 2, y: c.y - g.height! / 2 };
            })
        );
        add(`gateways-${pass}`, current);
    }
    // Reflect domain envelopes, then recompute the entries rather than merely
    // mirroring table cards. Left/right field ports make these distinct routing
    // candidates even when the abstract domain graph is symmetric.
    for (const axis of ['x', 'y'] as const) {
        const b = businessMapBounds(
            current.map((g) => ({
                x: g.x!,
                y: g.y!,
                width: g.width!,
                height: g.height!,
            }))
        );
        const mirrored = current.map((g) => ({
            ...g,
            x: axis === 'x' ? 2 * b.x + b.width - g.x! - g.width! : g.x,
            y: axis === 'y' ? 2 * b.y + b.height - g.y! - g.height! : g.y,
        }));
        const previous = new Map(mirrored.map((g) => [g.id, g]));
        const next = await separate(
            arrange(gatewayDirections(mirrored, links)).map((g) => {
                const c = center(previous.get(g.id)!);
                return { ...g, x: c.x - g.width! / 2, y: c.y - g.height! / 2 };
            })
        );
        add(`mirror-${axis}`, next);
    }
    candidates.sort(
        (a, b) => a.quality.score - b.quality.score || a.id.localeCompare(b.id)
    );
    // Bound expensive field-port routing to three promising placements. The
    // estimated score is a shortlist only; compare actual obstacle-aware paths
    // before choosing the final scene.
    const seen = new Set<string>();
    const linked = new Set(qualityLinks.flatMap((e) => [e.source, e.target]));
    const shortlist = candidates
        .filter((candidate) => {
            // Islands can contain internal FK; compare their endpoint geometry
            // too, rather than treating all island translations as equivalent.
            const points = candidate.groups
                .flatMap((g) =>
                    (g.children ?? [])
                        .filter((n) => linked.has(n.id))
                        .map((n) => ({
                            id: n.id,
                            x: g.x! + n.x!,
                            y: g.y! + n.y!,
                        }))
                )
                .sort((a, b) => a.id.localeCompare(b.id));
            const first = points[0] ?? { x: 0, y: 0 };
            const signature = JSON.stringify(
                points.map((p) => [
                    p.id,
                    Math.round((p.x - first.x) * 1000),
                    Math.round((p.y - first.y) * 1000),
                ])
            );
            if (seen.has(signature)) return false;
            seen.add(signature);
            return true;
        })
        .slice(0, Math.max(1, Math.min(3, routeBudget)));
    const finalists = shortlist.map((candidate, index) => ({
        ...candidate,
        quality:
            evaluateRoutes?.(candidate.groups, index, shortlist.length) ??
            candidate.quality,
    }));
    finalists.sort(
        (a, b) => a.quality.score - b.quality.score || a.id.localeCompare(b.id)
    );
    const best = finalists[0];
    if (!best) throw new Error('No collision-free business map candidate');
    return {
        id: graph.id,
        children: best.groups,
        businessQuality: best.quality,
        businessCandidates: finalists.map((c) => ({
            id: c.id,
            quality: c.quality,
        })),
    };
}
