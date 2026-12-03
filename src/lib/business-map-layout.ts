// Deterministic graph placement for business-map blocks and their owned tables.
// FK edges affect distance, never domain membership. No database links are added.
export interface MapBox {
    id: string;
    width: number;
    height: number;
    root?: boolean;
    anchor?: string | null;
}
export interface MapLink {
    source: string;
    target: string;
    weight: number;
}
interface Placed extends MapBox {
    x: number;
    y: number;
}
const center = (b: Placed) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const distance = (a: Placed, b: Placed) => {
    const p = center(a),
        q = center(b);
    return Math.hypot(p.x - q.x, p.y - q.y);
};
const overlaps = (a: Placed, b: Placed, gap: number) =>
    a.x < b.x + b.width + gap &&
    a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap &&
    a.y + a.height + gap > b.y;
const cross = (a: Placed, b: Placed, c: Placed, d: Placed) => {
    const p = center(a),
        q = center(b),
        r = center(c),
        s = center(d);
    const side = (u: typeof p, v: typeof p, w: typeof p) =>
        (v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x);
    return (
        side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0
    );
};

export function placeBusinessGraph(
    boxes: MapBox[],
    links: MapLink[],
    gap: number,
    options?: {
        aspectRatio?: number;
        directions?: ReadonlyMap<string, { x: number; y: number }>;
    }
) {
    const ids = new Set(boxes.map((b) => b.id));
    const edges = links
        .filter(
            (e) =>
                e.source !== e.target && ids.has(e.source) && ids.has(e.target)
        )
        .sort(
            (a, b) =>
                a.source.localeCompare(b.source) ||
                a.target.localeCompare(b.target) ||
                a.weight - b.weight
        );
    const byId = new Map(boxes.map((b) => [b.id, b]));
    const degree = new Map<string, number>();
    const incident = new Map<string, MapLink[]>();
    for (const e of edges)
        for (const id of [e.source, e.target]) {
            degree.set(id, (degree.get(id) ?? 0) + e.weight);
            if (!incident.has(id)) incident.set(id, []);
            incident.get(id)!.push(e);
        }
    const placed = new Map<string, Placed>();
    const cells = new Map<string, Placed[]>();
    const cellKeys = (b: Placed) => {
        const keys: string[] = [];
        for (
            let x = Math.floor((b.x - gap) / 1024);
            x <= Math.floor((b.x + b.width + gap) / 1024);
            x++
        )
            for (
                let y = Math.floor((b.y - gap) / 1024);
                y <= Math.floor((b.y + b.height + gap) / 1024);
                y++
            )
                keys.push(`${x}:${y}`);
        return keys;
    };
    const add = (b: Placed) => {
        placed.set(b.id, b);
        for (const key of cellKeys(b)) {
            if (!cells.has(key)) cells.set(key, []);
            cells.get(key)!.push(b);
        }
    };
    const remaining = new Set(ids);
    const ranks = new Map(
        boxes.map((box) => [
            box.id,
            (box.root ? 1e6 : 0) +
                (box.anchor && ids.has(box.anchor) ? -1e6 : 0) +
                (degree.get(box.id) ?? 0),
        ])
    );
    const children = new Map<string, string[]>();
    for (const box of boxes)
        if (box.anchor) {
            if (!children.has(box.anchor)) children.set(box.anchor, []);
            children.get(box.anchor)!.push(box.id);
        }
    while (remaining.size) {
        // Cache rank and update only affected neighbors. A rooted subtree is
        // placed before the next root can occupy its children's nearby slots.
        let id = '';
        for (const candidate of remaining)
            if (
                !id ||
                ranks.get(candidate)! > ranks.get(id)! ||
                (ranks.get(candidate) === ranks.get(id) &&
                    candidate.localeCompare(id) < 0)
            )
                id = candidate;
        remaining.delete(id);
        for (const edge of incident.get(id) ?? []) {
            const other = edge.source === id ? edge.target : edge.source;
            ranks.set(other, ranks.get(other)! + edge.weight * 100);
        }
        for (const child of children.get(id) ?? [])
            ranks.set(child, ranks.get(child)! + 11e6);
        const box = byId.get(id)!;
        if (!placed.size) {
            add({ ...box, x: 0, y: 0 });
            continue;
        }
        const neighbors = (incident.get(id) ?? []).flatMap((e) => {
            const other = placed.get(e.source === id ? e.target : e.source);
            return other ? [{ box: other, weight: e.weight }] : [];
        });
        const anchor = box.anchor ? placed.get(box.anchor) : undefined;
        if (anchor) neighbors.push({ box: anchor, weight: 6 });
        const all = [...placed.values()];
        const around = (b: Placed) => {
            const cx = b.x + (b.width - box.width) / 2,
                cy = b.y + (b.height - box.height) / 2;
            return [
                { x: b.x + b.width + gap, y: cy },
                { x: b.x - box.width - gap, y: cy },
                { x: cx, y: b.y + b.height + gap },
                { x: cx, y: b.y - box.height - gap },
                { x: b.x + b.width + gap, y: b.y + b.height + gap },
                { x: b.x - box.width - gap, y: b.y + b.height + gap },
                { x: b.x + b.width + gap, y: b.y - box.height - gap },
                { x: b.x - box.width - gap, y: b.y - box.height - gap },
            ].map((p) => ({ ...box, ...p }));
        };
        const focus = neighbors[0]?.box ?? all[0];
        const seeds = [
            ...new Map(
                [
                    ...neighbors
                        .sort((a, b) => b.weight - a.weight)
                        .slice(0, 12)
                        .map((n) => n.box),
                    ...all
                        .slice()
                        .sort((a, b) => distance(a, focus) - distance(b, focus))
                        .slice(0, 20),
                    all.reduce((a, b) => (a.x < b.x ? a : b)),
                    all.reduce((a, b) => (a.y < b.y ? a : b)),
                    all.reduce((a, b) =>
                        a.x + a.width > b.x + b.width ? a : b
                    ),
                    all.reduce((a, b) =>
                        a.y + a.height > b.y + b.height ? a : b
                    ),
                ].map((b) => [b.id, b])
            ).values(),
        ];
        const candidates = seeds
            .flatMap(around)
            .filter((p) =>
                cellKeys(p).every((key) =>
                    (cells.get(key) ?? []).every(
                        (b) => !overlaps(p, b, gap - 1)
                    )
                )
            );
        // At least the outermost block's outward candidate is always vacant.
        const extent = {
            x: Math.min(...all.map((b) => b.x)),
            y: Math.min(...all.map((b) => b.y)),
            right: Math.max(...all.map((b) => b.x + b.width)),
            bottom: Math.max(...all.map((b) => b.y + b.height)),
        };
        const established =
            boxes.length <= 100
                ? edges
                      .filter(
                          (e) => placed.has(e.source) && placed.has(e.target)
                      )
                      .sort(
                          (a, b) =>
                              b.weight - a.weight ||
                              a.source.localeCompare(b.source) ||
                              a.target.localeCompare(b.target)
                      )
                      .slice(0, 64)
                : [];
        const cost = (p: Placed) => {
            const w =
                Math.max(extent.right, p.x + p.width) - Math.min(extent.x, p.x);
            const h =
                Math.max(extent.bottom, p.y + p.height) -
                Math.min(extent.y, p.y);
            let score = (w + h) * 0.12 + Math.abs(w - h) * 0.08;
            if (options) {
                const target = options.aspectRatio ?? 1.5;
                score +=
                    (w + h) *
                    0.35 *
                    Math.max(0, Math.abs(Math.log(w / h / target)) - 0.2);
                const own = options.directions?.get(id);
                const inherited = box.anchor
                    ? options.directions?.get(box.anchor)
                    : undefined;
                const direction =
                    own ??
                    (inherited
                        ? { x: -inherited.x, y: -inherited.y }
                        : undefined);
                if (direction) {
                    const origin = anchor ?? focus,
                        a = center(origin),
                        b = center(p);
                    const length =
                        Math.hypot(b.x - a.x, b.y - a.y) *
                        Math.hypot(direction.x, direction.y);
                    if (length)
                        score +=
                            (1 -
                                ((b.x - a.x) * direction.x +
                                    (b.y - a.y) * direction.y) /
                                    length) *
                            gap *
                            8;
                }
            }
            for (const n of neighbors) score += distance(p, n.box) * n.weight;
            // This is an ordering heuristic. Actual FK routing still uses field
            // endpoints in the canvas, so zero crossings are not promised.
            if (boxes.length <= 100)
                for (const n of neighbors.slice(0, 6))
                    for (const e of established) {
                        if ([e.source, e.target].includes(n.box.id)) continue;
                        if (
                            cross(
                                p,
                                n.box,
                                placed.get(e.source)!,
                                placed.get(e.target)!
                            )
                        )
                            score += gap * 3 * n.weight * e.weight;
                    }
            if (!neighbors.length)
                score +=
                    Math.hypot(p.x + p.width / 2, p.y + p.height / 2) * 0.3;
            return score;
        };
        let best: Placed | undefined,
            bestCost = Infinity;
        // With an actual external entry direction, explanatory children belong
        // behind that entry. Keep integration tables free to face their own
        // neighbors; a geometric center is not a mandatory business root.
        const outward = box.anchor
            ? options?.directions?.get(box.anchor)
            : undefined;
        const behind =
            anchor &&
            outward &&
            !options?.directions?.has(id) &&
            Math.hypot(outward.x, outward.y) > 0.1
                ? candidates.filter((p) =>
                      Math.abs(outward.x) >= Math.abs(outward.y)
                          ? outward.x < 0
                              ? p.x >= anchor.x + anchor.width + gap - 1
                              : p.x + p.width <= anchor.x - gap + 1
                          : outward.y < 0
                            ? p.y >= anchor.y + anchor.height + gap - 1
                            : p.y + p.height <= anchor.y - gap + 1
                  )
                : [];
        for (const p of behind.length ? behind : candidates) {
            const score = cost(p);
            if (score < bestCost) {
                best = p;
                bestCost = score;
            }
        }
        add(best!);
    }
    const all = [...placed.values()];
    const minX = Math.min(0, ...all.map((b) => b.x)),
        minY = Math.min(0, ...all.map((b) => b.y));
    return new Map(
        all.map((b) => [b.id, { ...b, x: b.x - minX, y: b.y - minY }])
    );
}
