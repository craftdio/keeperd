import { colorOptions } from './colors';

export const taxonomyColor = '#94a3b8';
type Neighbors = Map<string, Map<string, number>>;
export interface DomainColorBox {
    domainId: string;
    x: number;
    y: number;
    width: number;
    height: number;
}

// Euclidean distance in OKLab follows perceived differences more closely than
// RGB or hue alone, including differences in lightness and saturation.
function lab(hex: string): number[] {
    if (!/^#[\da-f]{6}$/i.test(hex)) return [0, 0, 0];
    const [r, g, b] = [1, 3, 5].map((offset) => {
        const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
        return channel <= 0.04045
            ? channel / 12.92
            : ((channel + 0.055) / 1.055) ** 2.4;
    });
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
}
const distance = (a: number[], b: number[]) =>
    Math.hypot(...a.map((value, index) => value - b[index]));
export const domainColorDistance = (a: string, b: string) =>
    distance(lab(a), lab(b));

function vividColor(hue: number): string {
    return (
        '#' +
        [0, 8, 4]
            .map((n) => {
                const k = (n + hue / 30) % 12;
                return Math.round(
                    (0.62 - 0.29 * Math.max(-1, Math.min(k - 3, 9 - k, 1))) *
                        255
                )
                    .toString(16)
                    .padStart(2, '0');
            })
            .join('')
    );
}
const candidates = [
    ...new Set([
        '#3b82f6',
        ...colorOptions.filter(
            (color) => ![taxonomyColor, '#a8a29e'].includes(color)
        ),
        ...Array.from({ length: 72 }, (_, index) => vividColor(index * 5)),
    ]),
].map((color) => ({ color, lab: lab(color) }));
const grayLab = lab(taxonomyColor);

// Use actual placed rectangles, including pinned Area members. A long domain
// is close when any of its members is close, not only when its centroid is.
export function spatialDomainNeighbors(boxes: DomainColorBox[]): Neighbors {
    const gaps = new Map<string, Map<string, number>>();
    for (let i = 0; i < boxes.length; i++) {
        const a = boxes[i];
        for (let j = i + 1; j < boxes.length; j++) {
            const b = boxes[j];
            if (a.domainId === b.domainId) continue;
            const gap = Math.hypot(
                Math.max(0, a.x - b.x - b.width, b.x - a.x - a.width),
                Math.max(0, a.y - b.y - b.height, b.y - a.y - a.height)
            );
            for (const [from, to] of [
                [a.domainId, b.domainId],
                [b.domainId, a.domainId],
            ]) {
                if (!gaps.has(from)) gaps.set(from, new Map());
                const row = gaps.get(from)!;
                row.set(to, Math.min(row.get(to) ?? Infinity, gap));
            }
        }
    }
    return new Map(
        [...gaps].map(([id, row]) => [
            id,
            new Map(
                [...row].map(([other, gap]) => [other, 1 / (1 + gap / 600)])
            ),
        ])
    );
}

export function allocateDomainColors(
    ids: string[],
    {
        fixed = new Map<string, string>(),
        neighbors = new Map(),
    }: { fixed?: ReadonlyMap<string, string>; neighbors?: Neighbors } = {}
): Map<string, string> {
    const assigned = new Map(fixed);
    const used = new Set(
        [...fixed.values()].map((color) => color.toLowerCase())
    );
    const labs = new Map([...fixed].map(([id, color]) => [id, lab(color)]));
    const remaining = new Set(
        [...ids].filter((id) => !assigned.has(id)).sort()
    );
    while (remaining.size) {
        // Color domains beside already colored groups first. Ties are stable
        // across equivalent AI responses and table iteration order.
        const priority = (id: string) =>
            [...(neighbors.get(id) ?? [])].reduce(
                (sum, [other, weight]) =>
                    sum + (assigned.has(other) ? weight : 0),
                0
            );
        const id = [...remaining].sort(
            (a, b) => priority(b) - priority(a) || a.localeCompare(b)
        )[0];
        let best = candidates[0];
        let bestScore = -Infinity;
        const available = candidates.filter(
            (candidate) => !used.has(candidate.color.toLowerCase())
        );
        // Historical domains from other branches can exhaust the base pool.
        let extra = used.size;
        while (!available.length) {
            const color = vividColor((++extra * 137.508) % 360);
            if (!used.has(color.toLowerCase()))
                available.push({ color, lab: lab(color) });
        }
        for (const candidate of available) {
            let score = distance(candidate.lab, grayLab) / 0.35;
            for (const [other, otherLab] of labs) {
                const weight = neighbors.get(id)?.get(other) ?? 0;
                score = Math.min(
                    score,
                    distance(candidate.lab, otherLab) / (0.35 + 0.65 * weight)
                );
            }
            if (!assigned.size) {
                best = candidates[0];
                break;
            }
            if (score > bestScore) {
                best = candidate;
                bestScore = score;
            }
        }
        assigned.set(id, best.color);
        used.add(best.color.toLowerCase());
        labs.set(id, best.lab);
        remaining.delete(id);
    }
    return assigned;
}
