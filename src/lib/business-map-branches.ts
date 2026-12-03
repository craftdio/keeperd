import type { ElkNode } from 'elkjs';
import { placeBusinessGraph } from './business-map-layout';
export interface BusinessOwnership {
    root: boolean;
    anchor?: string | null;
}
export type GatewayDirections = ReadonlyMap<string, { x: number; y: number }>;
// Ownership determines which centers and branches stay together. Coordinates
// can fan out in two dimensions; FK rank is not a mandatory column constraint.
export function layoutBusinessBranches(
    group: ElkNode,
    ownership: ReadonlyMap<string, BusinessOwnership>,
    edges: { sources: string[]; targets: string[] }[],
    directions?: GatewayDirections
): ElkNode {
    const nodes = group.children ?? [],
        ids = new Set(nodes.map((n) => n.id));
    if (
        ids.size !== nodes.length ||
        nodes.some(
            (n) =>
                !Number.isFinite(n.width) ||
                !Number.isFinite(n.height) ||
                n.width! <= 0 ||
                n.height! <= 0
        )
    )
        throw new Error('Invalid branch input');
    const boxes = nodes.map((n) => ({
        id: n.id,
        width: n.width!,
        height: n.height!,
        root: ownership.get(n.id)?.root,
        anchor: ids.has(ownership.get(n.id)?.anchor ?? '')
            ? ownership.get(n.id)?.anchor
            : null,
    }));
    const links = edges.flatMap((e) =>
        e.sources.flatMap((source) =>
            e.targets
                .filter(
                    (target) =>
                        ids.has(source) && ids.has(target) && source !== target
                )
                .map((target) => ({
                    source,
                    target,
                    weight: ownership.get(target)?.anchor === source ? 3 : 1,
                }))
        )
    );
    const positions = placeBusinessGraph(boxes, links, 100, {
        aspectRatio: 1.5,
        directions,
    });
    const children = nodes.map((n) => {
        const p = positions.get(n.id);
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y))
            throw new Error('Incomplete branch coverage');
        return { ...n, x: p.x + 48, y: p.y + 64 };
    });
    return {
        ...group,
        x: 0,
        y: 0,
        children,
        width: Math.max(0, ...children.map((n) => n.x + n.width!)) + 48,
        height: Math.max(0, ...children.map((n) => n.y + n.height!)) + 48,
    };
}
