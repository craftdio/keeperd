import type { DBTable } from './domain/db-table';
import { getTableDimensions } from './domain/db-table';
import type { DBRelationship } from './domain/db-relationship';
import type { Note } from './domain/note';
import { tableVisibleFields } from './table-visible-fields';
import {
    TABLE_FIELD_START_Y,
    TABLE_FIELD_HEIGHT,
    getOverviewTableHeight,
} from '../pages/editor-page/canvas/table-node/table-overview-handles';

export interface Point {
    x: number;
    y: number;
}
export interface BusinessRoute {
    id: string;
    obstructed?: boolean;
    points: Point[];
    sourceSide: 'left' | 'right';
    targetSide: 'left' | 'right';
}
export interface RouteBox {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
}
export interface RouteGeometry {
    boxes: RouteBox[];
    edges: {
        id: string;
        source: string;
        target: string;
        sourceY: number;
        targetY: number;
    }[];
}
export const businessTableDimensions = (table: DBTable) => ({
    ...getTableDimensions(table),
    height: Math.max(
        getTableDimensions(table).height,
        getOverviewTableHeight(
            Math.min(
                table.fields.length,
                table.expanded ? table.fields.length : 10
            ),
            table.fields.length > 10
        )
    ),
});
export function routingGeometry(
    tables: DBTable[],
    relationships: DBRelationship[],
    notes: Note[] = []
): RouteGeometry {
    const related = new Set(
        relationships.flatMap((r) => [r.sourceFieldId, r.targetFieldId])
    );
    const byId = new Map(tables.map((t) => [t.id, t]));
    const visible = new Map(
        tables.map((t) => [
            t.id,
            tableVisibleFields(t.fields, !!t.expanded, related),
        ])
    );
    const y = (t: DBTable, id: string) => {
        const fields = visible.get(t.id)!;
        const index = fields.findIndex((f) => f.id === id);
        return (
            t.y +
            TABLE_FIELD_START_Y +
            (index < 0
                ? (fields.length * TABLE_FIELD_HEIGHT) / 2
                : index * TABLE_FIELD_HEIGHT + TABLE_FIELD_HEIGHT / 2)
        );
    };
    return {
        boxes: [
            ...tables.map((t) => ({
                id: t.id,
                x: t.x,
                y: t.y,
                ...businessTableDimensions(t),
            })),
            ...notes.map((n) => ({
                id: `note:${n.id}`,
                x: n.x,
                y: n.y,
                width: n.width,
                height: n.height,
            })),
        ].sort((a, b) => a.id.localeCompare(b.id)),
        edges: relationships
            .flatMap((r) => {
                const s = byId.get(r.sourceTableId),
                    t = byId.get(r.targetTableId);
                return s &&
                    t &&
                    s.fields.some((f) => f.id === r.sourceFieldId) &&
                    t.fields.some((f) => f.id === r.targetFieldId)
                    ? [
                          {
                              id: r.id,
                              source: s.id,
                              target: t.id,
                              sourceY: y(s, r.sourceFieldId),
                              targetY: y(t, r.targetFieldId),
                          },
                      ]
                    : [];
            })
            .sort((a, b) => a.id.localeCompare(b.id)),
    };
}
export const routeKey = (geometry: RouteGeometry) => JSON.stringify(geometry);
export function segmentHitsBox(a: Point, b: Point, r: RouteBox, padding = 0) {
    const left = r.x - padding,
        right = r.x + r.width + padding,
        top = r.y - padding,
        bottom = r.y + r.height + padding;
    if (a.x === b.x)
        return (
            a.x > left &&
            a.x < right &&
            Math.max(a.y, b.y) > top &&
            Math.min(a.y, b.y) < bottom
        );
    if (a.y === b.y)
        return (
            a.y > top &&
            a.y < bottom &&
            Math.max(a.x, b.x) > left &&
            Math.min(a.x, b.x) < right
        );
    return true;
}
export function routeIsClear(
    points: Point[],
    boxes: RouteBox[],
    source: string,
    target: string
) {
    return (
        points.length >= 2 &&
        points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)) &&
        points
            .slice(1)
            .every((p, i) =>
                boxes.every(
                    (box) =>
                        (i === 0 && box.id === source) ||
                        (i === points.length - 2 && box.id === target) ||
                        !segmentHitsBox(points[i], p, box)
                )
            )
    );
}
const simplify = (points: Point[]) =>
    points.filter(
        (p, i) =>
            !i ||
            i === points.length - 1 ||
            !(
                (points[i - 1].x === p.x && points[i + 1].x === p.x) ||
                (points[i - 1].y === p.y && points[i + 1].y === p.y)
            )
    );
export const routePath = (points: Point[]) =>
    points.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');

// Compressed orthogonal visibility grid. Cells/segments are inspected lazily;
// there is no dense grid allocation, and searches have an explicit work bound.
export function routeFixedGeometry(
    geometry: RouteGeometry,
    onProgress?: (done: number, total: number) => void,
    seeds: BusinessRoute[] = []
): BusinessRoute[] {
    const { boxes, edges } = geometry,
        byId = new Map(boxes.map((b) => [b.id, b]));
    const xs = [
        ...new Set(boxes.flatMap((b) => [b.x - 24, b.x + b.width + 24])),
    ].sort((a, b) => a - b);
    const ys = [
        ...new Set([
            ...boxes.flatMap((b) => [b.y - 24, b.y + b.height + 24]),
            ...edges.flatMap((e) => [e.sourceY, e.targetY]),
        ]),
    ].sort((a, b) => a - b);
    if (!edges.length) return [];
    xs.unshift(xs[0] - 120);
    xs.push(xs[xs.length - 1] + 120);
    ys.unshift(ys[0] - 120);
    ys.push(ys[ys.length - 1] + 120);
    const cells = new Map<string, RouteBox[]>();
    for (const b of boxes)
        for (
            let x = Math.floor(b.x / 512);
            x <= Math.floor((b.x + b.width) / 512);
            x++
        )
            for (
                let y = Math.floor(b.y / 512);
                y <= Math.floor((b.y + b.height) / 512);
                y++
            ) {
                const k = `${x}:${y}`;
                if (!cells.has(k)) cells.set(k, []);
                cells.get(k)!.push(b);
            }
    const clear = (a: Point, b: Point) => {
        const seen = new Set<RouteBox>();
        for (
            let x = Math.floor(Math.min(a.x, b.x) / 512);
            x <= Math.floor(Math.max(a.x, b.x) / 512);
            x++
        )
            for (
                let y = Math.floor(Math.min(a.y, b.y) / 512);
                y <= Math.floor(Math.max(a.y, b.y) / 512);
                y++
            )
                for (const box of cells.get(`${x}:${y}`) ?? [])
                    if (!seen.has(box)) {
                        seen.add(box);
                        if (segmentHitsBox(a, b, box, 8)) return false;
                    }
        return true;
    };
    const validity = new Map<string, boolean>(),
        usage = new Map<string, number>();
    const validSeeds = validRouteSeeds(geometry, seeds);
    const seedMap = new Map(validSeeds.map((r) => [r.id, r]));
    type RoutedSegment = { a: Point; b: Point; source: string; target: string };
    const lanes = new Map<string, RoutedSegment[]>(),
        recorded = new Set<string>();
    const segmentCells = (a: Point, b: Point) => {
        const keys: string[] = [];
        for (
            let x = Math.floor(Math.min(a.x, b.x) / 512);
            x <= Math.floor(Math.max(a.x, b.x) / 512);
            x++
        )
            for (
                let y = Math.floor(Math.min(a.y, b.y) / 512);
                y <= Math.floor(Math.max(a.y, b.y) / 512);
                y++
            )
                keys.push(`${x}:${y}`);
        return keys;
    };
    const record = (
        route: BusinessRoute,
        edge: RouteGeometry['edges'][number]
    ) => {
        if (recorded.has(route.id)) return;
        recorded.add(route.id);
        for (let i = 1; i < route.points.length; i++) {
            const segment = {
                a: route.points[i - 1],
                b: route.points[i],
                source: edge.source,
                target: edge.target,
            };
            for (const key of segmentCells(segment.a, segment.b)) {
                if (!lanes.has(key)) lanes.set(key, []);
                lanes.get(key)!.push(segment);
            }
        }
    };
    const edgeById = new Map(edges.map((e) => [e.id, e]));
    for (const route of validSeeds) record(route, edgeById.get(route.id)!);
    const routeCost = (
        points: Point[],
        edge: RouteGeometry['edges'][number]
    ) => {
        let cost = points.length * 24;
        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1],
                b = points[i];
            cost += Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
            const seen = new Set<RoutedSegment>();
            for (const key of segmentCells(a, b))
                for (const prior of lanes.get(key) ?? []) {
                    if (seen.has(prior)) continue;
                    seen.add(prior);
                    if (
                        [prior.source, prior.target].some(
                            (id) => id === edge.source || id === edge.target
                        )
                    )
                        continue;
                    const horizontal = a.y === b.y,
                        otherHorizontal = prior.a.y === prior.b.y;
                    if (horizontal !== otherHorizontal) {
                        const h = horizontal ? { a, b } : prior,
                            v = horizontal ? prior : { a, b };
                        if (
                            v.a.x > Math.min(h.a.x, h.b.x) &&
                            v.a.x < Math.max(h.a.x, h.b.x) &&
                            h.a.y > Math.min(v.a.y, v.b.y) &&
                            h.a.y < Math.max(v.a.y, v.b.y)
                        )
                            cost += 1000;
                    } else if (horizontal && a.y === prior.a.y)
                        cost +=
                            Math.max(
                                0,
                                Math.min(
                                    Math.max(a.x, b.x),
                                    Math.max(prior.a.x, prior.b.x)
                                ) -
                                    Math.max(
                                        Math.min(a.x, b.x),
                                        Math.min(prior.a.x, prior.b.x)
                                    )
                            ) * 0.8;
                    else if (!horizontal && a.x === prior.a.x)
                        cost +=
                            Math.max(
                                0,
                                Math.min(
                                    Math.max(a.y, b.y),
                                    Math.max(prior.a.y, prior.b.y)
                                ) -
                                    Math.max(
                                        Math.min(a.y, b.y),
                                        Math.min(prior.a.y, prior.b.y)
                                    )
                            ) * 0.8;
                }
        }
        return cost;
    };

    const count = xs.length,
        index = (x: number, y: number) => y * count + x,
        point = (n: number) => ({
            x: xs[n % count],
            y: ys[Math.floor(n / count)],
        });
    const key = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);
    const search = (start: Point, end: Point): Point[] | undefined => {
        const a = index(xs.indexOf(start.x), ys.indexOf(start.y)),
            b = index(xs.indexOf(end.x), ys.indexOf(end.y));
        if (a < 0 || b < 0) return;
        const heap: { state: number; f: number }[] = [];
        const push = (value: (typeof heap)[number]) => {
            heap.push(value);
            let i = heap.length - 1;
            while (i) {
                const p = (i - 1) >> 1;
                if (heap[p].f <= value.f) break;
                heap[i] = heap[p];
                i = p;
            }
            heap[i] = value;
        };
        const pop = () => {
            const top = heap[0],
                last = heap.pop()!;
            if (heap.length) {
                let i = 0;
                while (i * 2 + 1 < heap.length) {
                    let c = i * 2 + 1;
                    if (c + 1 < heap.length && heap[c + 1].f < heap[c].f) c++;
                    if (heap[c].f >= last.f) break;
                    heap[i] = heap[c];
                    i = c;
                }
                heap[i] = last;
            }
            return top;
        };
        const scores = new Map<number, number>(),
            previous = new Map<number, number>(),
            closed = new Set<number>();
        for (const dir of [0, 1]) {
            scores.set(a * 2 + dir, 0);
            push({
                state: a * 2 + dir,
                f: Math.abs(start.x - end.x) + Math.abs(start.y - end.y),
            });
        }
        while (heap.length && closed.size < 64000) {
            const { state } = pop();
            if (closed.has(state)) continue;
            closed.add(state);
            const n = Math.floor(state / 2),
                p = point(n),
                xi = n % count,
                yi = Math.floor(n / count);
            if (n === b) {
                const path: Point[] = [];
                let cursor: number | undefined = state;
                while (cursor !== undefined) {
                    path.push(point(Math.floor(cursor / 2)));
                    cursor = previous.get(cursor);
                }
                path.reverse();
                for (let i = 1; i < path.length; i++) {
                    const k = key(
                        index(
                            xs.indexOf(path[i - 1].x),
                            ys.indexOf(path[i - 1].y)
                        ),
                        index(xs.indexOf(path[i].x), ys.indexOf(path[i].y))
                    );
                    usage.set(k, (usage.get(k) ?? 0) + 1);
                }
                return simplify(path);
            }
            const neighbors = [
                ...(xi ? [[n - 1, 0]] : []),
                ...(xi + 1 < count ? [[n + 1, 0]] : []),
                ...(yi ? [[n - count, 1]] : []),
                ...(yi + 1 < ys.length ? [[n + count, 1]] : []),
            ];
            for (const [next, dir] of neighbors) {
                const q = point(next),
                    k = key(n, next);
                let valid = validity.get(k);
                if (valid === undefined) {
                    valid = clear(p, q);
                    validity.set(k, valid);
                }
                if (!valid) continue;
                const ns = next * 2 + dir,
                    g =
                        scores.get(state)! +
                        Math.abs(p.x - q.x) +
                        Math.abs(p.y - q.y) +
                        (dir === state % 2 ? 0 : 32) +
                        (usage.get(k) ?? 0) * 8;
                if (g >= (scores.get(ns) ?? Infinity)) continue;
                scores.set(ns, g);
                previous.set(ns, state);
                push({
                    state: ns,
                    f: g + Math.abs(q.x - end.x) + Math.abs(q.y - end.y),
                });
            }
        }
    };
    const planOne = (
        edge: RouteGeometry['edges'][number],
        i: number
    ): BusinessRoute => {
        const source = byId.get(edge.source)!,
            target = byId.get(edge.target)!;
        const seed = seedMap.get(edge.id);
        if (seed) {
            onProgress?.(i + 1, edges.length);
            return seed;
        }
        if (source.id === target.id) {
            for (const side of ['right', 'left'] as const) {
                const x = side === 'right' ? source.x + source.width : source.x;
                const outside = x + (side === 'right' ? 48 : -48);
                const top = source.y - 24;
                const points =
                    edge.sourceY === edge.targetY
                        ? [
                              { x, y: edge.sourceY },
                              { x: outside, y: edge.sourceY },
                              { x: outside, y: top },
                              { x: x + (side === 'right' ? 24 : -24), y: top },
                              {
                                  x: x + (side === 'right' ? 24 : -24),
                                  y: edge.targetY,
                              },
                              { x, y: edge.targetY },
                          ]
                        : [
                              { x, y: edge.sourceY },
                              { x: outside, y: edge.sourceY },
                              { x: outside, y: edge.targetY },
                              { x, y: edge.targetY },
                          ];
                if (routeIsClear(points, boxes, source.id, target.id)) {
                    onProgress?.(i + 1, edges.length);
                    return {
                        id: edge.id,
                        points,
                        sourceSide: side,
                        targetSide: side,
                    };
                }
            }
        }
        const choices = (['left', 'right'] as const)
            .flatMap((sourceSide) =>
                (['left', 'right'] as const).map((targetSide) => {
                    const start = {
                            x:
                                sourceSide === 'left'
                                    ? source.x - 24
                                    : source.x + source.width + 24,
                            y: edge.sourceY,
                        },
                        end = {
                            x:
                                targetSide === 'left'
                                    ? target.x - 24
                                    : target.x + target.width + 24,
                            y: edge.targetY,
                        };
                    return {
                        sourceSide,
                        targetSide,
                        start,
                        end,
                        d:
                            Math.abs(start.x - end.x) +
                            Math.abs(start.y - end.y),
                    };
                })
            )
            .sort((a, b) => a.d - b.d);
        let bestSimple: BusinessRoute | undefined,
            bestSimpleCost = Infinity;
        for (const c of choices) {
            const first = {
                x: c.sourceSide === 'left' ? source.x : source.x + source.width,
                y: edge.sourceY,
            };
            const last = {
                x: c.targetSide === 'left' ? target.x : target.x + target.width,
                y: edge.targetY,
            };
            const fractions =
                boxes.length <= 250 && edges.length <= 1200
                    ? [0.25, 0.5, 0.75]
                    : [0.5];
            const candidates = [
                [c.start, { x: c.start.x, y: c.end.y }, c.end],
                [c.start, { x: c.end.x, y: c.start.y }, c.end],
                ...fractions.flatMap((f) => {
                    const x = c.start.x + (c.end.x - c.start.x) * f,
                        y = c.start.y + (c.end.y - c.start.y) * f;
                    return [
                        [
                            c.start,
                            { x, y: c.start.y },
                            { x, y: c.end.y },
                            c.end,
                        ],
                        [
                            c.start,
                            { x: c.start.x, y },
                            { x: c.end.x, y },
                            c.end,
                        ],
                    ];
                }),
            ];
            for (const path of candidates) {
                const points = simplify([first, ...path, last]);
                const sourceExit = points[1].x - points[0].x,
                    targetExit = points.at(-2)!.x - points.at(-1)!.x;
                const portsOutward =
                    (c.sourceSide === 'left'
                        ? sourceExit <= 0
                        : sourceExit >= 0) &&
                    (c.targetSide === 'left'
                        ? targetExit <= 0
                        : targetExit >= 0);
                if (
                    portsOutward &&
                    routeIsClear(points, boxes, source.id, target.id)
                ) {
                    const cost = routeCost(points, edge);
                    if (cost < bestSimpleCost) {
                        bestSimpleCost = cost;
                        bestSimple = {
                            id: edge.id,
                            points,
                            sourceSide: c.sourceSide,
                            targetSide: c.targetSide,
                        };
                    }
                }
            }
        }
        if (bestSimple) {
            onProgress?.(i + 1, edges.length);
            return bestSimple;
        }
        for (const c of choices) {
            const middle = search(c.start, c.end);
            if (!middle) continue;
            const points = simplify([
                {
                    x:
                        c.sourceSide === 'left'
                            ? source.x
                            : source.x + source.width,
                    y: edge.sourceY,
                },
                ...middle,
                {
                    x:
                        c.targetSide === 'left'
                            ? target.x
                            : target.x + target.width,
                    y: edge.targetY,
                },
            ]);
            if (routeIsClear(points, boxes, source.id, target.id)) {
                onProgress?.(i + 1, edges.length);
                return {
                    id: edge.id,
                    points,
                    sourceSide: c.sourceSide,
                    targetSide: c.targetSide,
                };
            }
        }
        // Existing, overlapping manual nodes can make an obstacle-free path
        // impossible. Retain the FK visibly; never drop a table or connection.
        const c = choices[0];
        onProgress?.(i + 1, edges.length);
        return {
            id: edge.id,
            obstructed: true,
            sourceSide: c.sourceSide,
            targetSide: c.targetSide,
            points: [
                {
                    x:
                        c.sourceSide === 'left'
                            ? source.x
                            : source.x + source.width,
                    y: edge.sourceY,
                },
                c.start,
                { x: c.start.x, y: c.end.y },
                c.end,
                {
                    x:
                        c.targetSide === 'left'
                            ? target.x
                            : target.x + target.width,
                    y: edge.targetY,
                },
            ],
        };
    };
    return edges.map((edge, i) => {
        const route = planOne(edge, i);
        record(route, edge);
        return route;
    });
}

// Adapt only tiny DOM measurement/rounding offsets. Live dragging must use the
// renderer's current fallback until a route for the new geometry is available.
export function adaptBusinessRoute(
    route: BusinessRoute,
    start: Point,
    end: Point
): Point[] | undefined {
    const points = route.points.map((p) => ({ ...p }));
    if (points.length < 2) return;
    const moved = (a: Point, b: Point) =>
        Math.abs(a.x - b.x) > 10 || Math.abs(a.y - b.y) > 10;
    if (moved(points[0], start) || moved(points.at(-1)!, end)) return;
    if (points.length === 2) {
        if (start.y === end.y) return [start, end];
        const x = (start.x + end.x) / 2;
        return [start, { x, y: start.y }, { x, y: end.y }, end];
    }
    if (points.length < 4) return;
    points[0] = start;
    points[1].y = start.y;
    points[points.length - 1] = end;
    points[points.length - 2].y = end.y;
    return points;
}
export function validRouteSeeds(
    geometry: RouteGeometry,
    routes: Iterable<BusinessRoute>,
    previous?: RouteGeometry
): BusinessRoute[] {
    const boxes = new Map(geometry.boxes.map((b) => [b.id, b]));
    const edges = new Map(geometry.edges.map((e) => [e.id, e]));
    const previousBoxes = new Map(previous?.boxes.map((b) => [b.id, b]));
    const changed = previous
        ? geometry.boxes.filter((b) => {
              const old = previousBoxes.get(b.id);
              return (
                  !old ||
                  old.x !== b.x ||
                  old.y !== b.y ||
                  old.width !== b.width ||
                  old.height !== b.height
              );
          })
        : geometry.boxes;
    if (previous && changed.length > 64) return [];
    return [...routes].filter((route) => {
        const edge = edges.get(route.id);
        if (!edge || route.obstructed || route.points.length < 2) return false;
        const a = boxes.get(edge.source)!,
            b = boxes.get(edge.target)!;
        const first = route.points[0],
            last = route.points.at(-1)!;
        return (
            Math.abs(
                first.x - (route.sourceSide === 'left' ? a.x : a.x + a.width)
            ) < 0.001 &&
            Math.abs(first.y - edge.sourceY) < 0.001 &&
            Math.abs(
                last.x - (route.targetSide === 'left' ? b.x : b.x + b.width)
            ) < 0.001 &&
            Math.abs(last.y - edge.targetY) < 0.001 &&
            routeIsClear(route.points, changed, a.id, b.id)
        );
    });
}
