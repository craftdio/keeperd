import type { ElkNode } from 'elkjs';
export interface MapQualityLink {
    id?: string;
    source: string;
    target: string;
    weight: number;
}
interface Box {
    id: string;
    domain: string;
    x: number;
    y: number;
    width: number;
    height: number;
}
interface Segment {
    a: { x: number; y: number };
    b: { x: number; y: number };
}
export interface BusinessMapQuality {
    score: number;
    aspect: number;
    emptySpace: number;
    verticalExcess: number;
    meanLinkLength: number;
    crossings: number;
    sharedLaneLength: number;
    gatewayPenalty: number;
    overlaps: number;
}
const bounds = (
    boxes: { x: number; y: number; width: number; height: number }[]
) => {
    const x = Math.min(...boxes.map((b) => b.x)),
        y = Math.min(...boxes.map((b) => b.y));
    return {
        x,
        y,
        width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
        height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
    };
};
export const businessMapBounds = bounds;
export function measureBusinessMap(
    groups: ElkNode[],
    links: MapQualityLink[],
    targetAspect = 1.6,
    routedPoints?: ReadonlyMap<string, readonly { x: number; y: number }[]>
): BusinessMapQuality {
    if (!groups.length)
        return {
            score: 0,
            aspect: 1,
            emptySpace: 0,
            verticalExcess: 0,
            meanLinkLength: 0,
            crossings: 0,
            sharedLaneLength: 0,
            gatewayPenalty: 0,
            overlaps: 0,
        };
    const boxes: Box[] = groups.flatMap((g) =>
        (g.children ?? []).map((n) => ({
            id: n.id,
            domain: g.id,
            x: g.x! + n.x!,
            y: g.y! + n.y!,
            width: n.width!,
            height: n.height!,
        }))
    );
    const byId = new Map(boxes.map((b) => [b.id, b])),
        domains = new Map(groups.map((g) => [g.id, g]));
    let overlaps = 0;
    for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i],
                b = boxes[j];
            if (
                a.x < b.x + b.width &&
                a.x + a.width > b.x &&
                a.y < b.y + b.height &&
                a.y + a.height > b.y
            )
                overlaps++;
        }
    const frame = bounds(
        groups.map((g) => ({
            x: g.x!,
            y: g.y!,
            width: g.width!,
            height: g.height!,
        }))
    );
    const aspect = frame.width / frame.height;
    const occupied = groups.reduce((s, g) => s + g.width! * g.height!, 0);
    const emptySpace = Math.max(0, 1 - occupied / (frame.width * frame.height));
    const verticalExcess =
        groups.reduce(
            (s, g) =>
                s +
                ((g.children?.length ?? 0) > 1
                    ? Math.max(0, g.height! / g.width! - 2.2)
                    : 0),
            0
        ) / groups.length;
    const scale =
        boxes.reduce((s, b) => s + Math.hypot(b.width, b.height), 0) /
        Math.max(1, boxes.length);
    const valid = links
        .filter(
            (e) =>
                e.source !== e.target &&
                byId.has(e.source) &&
                byId.has(e.target)
        )
        .slice()
        .sort(
            (a, b) =>
                a.source.localeCompare(b.source) ||
                a.target.localeCompare(b.target) ||
                a.weight - b.weight
        );
    let length = 0,
        totalWeight = 0,
        gateway = 0,
        gatewayWeight = 0;
    const center = (b: {
        x: number;
        y: number;
        width: number;
        height: number;
    }) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const paths = valid.map((e) => {
        const a = byId.get(e.source)!,
            b = byId.get(e.target)!,
            p = center(a),
            q = center(b);
        const combos = ([false, true] as const)
            .flatMap((rightA) =>
                ([false, true] as const).map((rightB) => ({
                    rightA,
                    rightB,
                    x1: a.x + (rightA ? a.width : 0),
                    x2: b.x + (rightB ? b.width : 0),
                }))
            )
            .sort((a, b) => Math.abs(a.x1 - a.x2) - Math.abs(b.x1 - b.x2));
        const c = combos[0];
        const x =
            c.rightA === c.rightB
                ? c.rightA
                    ? Math.max(a.x + a.width, b.x + b.width) + 40
                    : Math.min(a.x, b.x) - 40
                : (c.x1 + c.x2) / 2;
        const points = (e.id && routedPoints?.get(e.id)) || [
            { x: c.x1, y: p.y },
            { x, y: p.y },
            { x, y: q.y },
            { x: c.x2, y: q.y },
        ];
        const segments = points
            .slice(1)
            .map((b, i) => ({ a: points[i], b }))
            .filter((s) => s.a.x !== s.b.x || s.a.y !== s.b.y);
        length +=
            segments.reduce(
                (s, e) => s + Math.abs(e.a.x - e.b.x) + Math.abs(e.a.y - e.b.y),
                0
            ) * e.weight;
        totalWeight += e.weight;
        if (a.domain !== b.domain)
            for (const [own, other] of [
                [a, b],
                [b, a],
            ]) {
                const g = domains.get(own.domain)!,
                    h = domains.get(other.domain)!;
                const gc = center({
                        x: g.x!,
                        y: g.y!,
                        width: g.width!,
                        height: g.height!,
                    }),
                    hc = center({
                        x: h.x!,
                        y: h.y!,
                        width: h.width!,
                        height: h.height!,
                    });
                const d = Math.hypot(hc.x - gc.x, hc.y - gc.y);
                if (!d) continue;
                const dx = (hc.x - gc.x) / d,
                    dy = (hc.y - gc.y) / d,
                    pc = center(own),
                    reach =
                        (Math.abs(dx) * g.width!) / 2 +
                        (Math.abs(dy) * g.height!) / 2;
                gateway +=
                    (1 -
                        ((pc.x - gc.x) * dx + (pc.y - gc.y) * dy) /
                            Math.max(1, reach)) *
                    e.weight;
                gatewayWeight += e.weight;
            }
        return { ...e, segments };
    });
    // Deterministic, bounded sample for pairwise crossing/lane evaluation. Every
    // real FK is retained and contributes to length; this is a placement score,
    // not the final field-port router or a proof of a globally optimal drawing.
    const sampled =
        paths.length <= 256
            ? paths
            : Array.from(
                  { length: 256 },
                  (_, i) => paths[Math.floor((i * paths.length) / 256)]
              );
    let crossings = 0,
        sharedLaneLength = 0,
        pairs = 0;
    const intersection = (a: Segment, b: Segment) => {
        const horizontal = a.a.y === a.b.y,
            otherHorizontal = b.a.y === b.b.y;
        if (horizontal !== otherHorizontal) {
            const h = horizontal ? a : b,
                v = horizontal ? b : a;
            return v.a.x > Math.min(h.a.x, h.b.x) &&
                v.a.x < Math.max(h.a.x, h.b.x) &&
                h.a.y > Math.min(v.a.y, v.b.y) &&
                h.a.y < Math.max(v.a.y, v.b.y)
                ? 1
                : 0;
        }
        return 0;
    };
    const shared = (a: Segment, b: Segment) => {
        if (a.a.y === a.b.y && b.a.y === b.b.y && a.a.y === b.a.y)
            return Math.max(
                0,
                Math.min(Math.max(a.a.x, a.b.x), Math.max(b.a.x, b.b.x)) -
                    Math.max(Math.min(a.a.x, a.b.x), Math.min(b.a.x, b.b.x))
            );
        if (a.a.x === a.b.x && b.a.x === b.b.x && a.a.x === b.a.x)
            return Math.max(
                0,
                Math.min(Math.max(a.a.y, a.b.y), Math.max(b.a.y, b.b.y)) -
                    Math.max(Math.min(a.a.y, a.b.y), Math.min(b.a.y, b.b.y))
            );
        return 0;
    };
    for (let i = 0; i < sampled.length; i++)
        for (let j = i + 1; j < sampled.length; j++) {
            const a = sampled[i],
                b = sampled[j];
            if (
                [a.source, a.target].some(
                    (id) => id === b.source || id === b.target
                )
            )
                continue;
            const weight = a.weight * b.weight;
            pairs += weight;
            for (const x of a.segments)
                for (const y of b.segments) {
                    crossings += intersection(x, y) * weight;
                    sharedLaneLength += shared(x, y) * weight;
                }
        }
    const meanLinkLength = length / Math.max(1, totalWeight),
        gatewayPenalty = gateway / Math.max(1, gatewayWeight);
    const score = overlaps
        ? Infinity
        : (meanLinkLength / Math.max(1, scale)) * 0.7 +
          (crossings / Math.max(1, pairs)) * 80 +
          (sharedLaneLength / (Math.max(1, pairs) * Math.max(1, scale))) * 3 +
          Math.abs(Math.log(aspect / targetAspect)) * 0.6 +
          emptySpace * 0.35 +
          verticalExcess * 0.8 +
          gatewayPenalty * 0.8;
    return {
        score,
        aspect,
        emptySpace,
        verticalExcess,
        meanLinkLength,
        crossings,
        sharedLaneLength,
        gatewayPenalty,
        overlaps,
    };
}
