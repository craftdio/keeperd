import { expect, it } from 'vitest';
import { layoutBusinessBranches } from './business-map-branches';
import type { BusinessOwnership } from './business-map-branches';
const star = (count: number) => {
    const children = Array.from({ length: count }, (_, i) => ({
        id: String(i).padStart(4, '0'),
        width: 337 + (i % 3) * 20,
        height: 300 + (i % 4) * 32,
    }));
    const ownership = new Map<string, BusinessOwnership>(
        children.map((n, i) => [
            n.id,
            { root: i === 0, anchor: i ? '0000' : null },
        ])
    );
    const edges = children
        .slice(1)
        .map((n) => ({ sources: ['0000'], targets: [n.id] }));
    return { group: { id: 'd', children }, ownership, edges };
};
it('fans sibling details around their root instead of stacking them in one rank', () => {
    const input = star(13);
    const out = layoutBusinessBranches(
        input.group,
        input.ownership,
        input.edges
    );
    const nodes = out.children!;
    expect(nodes).toHaveLength(13);
    expect(out.width! / out.height!).toBeGreaterThan(0.7);
    expect(out.width! / out.height!).toBeLessThan(2.8);
    const root = nodes.find((n) => n.id === '0000')!;
    expect(nodes.some((n) => n.x! + n.width! <= root.x!)).toBe(true);
    expect(nodes.some((n) => n.x! >= root.x! + root.width!)).toBe(true);
    for (const a of nodes)
        for (const b of nodes)
            if (a !== b)
                expect(
                    a.x! >= b.x! + b.width! ||
                        a.x! + a.width! <= b.x! ||
                        a.y! >= b.y! + b.height! ||
                        a.y! + a.height! <= b.y!
                ).toBe(true);
});
it('keeps an entry root toward its external neighbor and its owned details behind it', () => {
    const input = star(7);
    const out = layoutBusinessBranches(
        input.group,
        input.ownership,
        input.edges,
        new Map([['0000', { x: -1, y: 0 }]])
    );
    const root = out.children!.find((n) => n.id === '0000')!;
    const mean =
        out
            .children!.filter((n) => n.id !== '0000')
            .reduce((s, n) => s + n.x! + n.width! / 2, 0) / 6;
    expect(mean).toBeGreaterThan(root.x! + root.width! / 2);
});
it('does not lose IDs with 1000 nonuniform owned tables or depend on input order', () => {
    const input = star(1000);
    const out = layoutBusinessBranches(
        input.group,
        input.ownership,
        input.edges
    );
    expect(new Set(out.children!.map((n) => n.id))).toEqual(
        new Set(input.group.children.map((n) => n.id))
    );
    expect(
        out.children!.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))
    ).toBe(true);
    const small = star(12);
    const normal = layoutBusinessBranches(
        small.group,
        small.ownership,
        small.edges
    );
    const reversed = layoutBusinessBranches(
        { ...small.group, children: [...small.group.children].reverse() },
        small.ownership,
        [...small.edges].reverse()
    );
    expect(new Map(normal.children!.map((n) => [n.id, [n.x, n.y]]))).toEqual(
        new Map(reversed.children!.map((n) => [n.id, [n.x, n.y]]))
    );
});
it.each([
    { x: -1, y: 0 },
    { x: 1, y: 0 },
    { x: 0, y: -1 },
    { x: 0, y: 1 },
])(
    'places the entry on the boundary facing %j with explanatory tables behind it',
    (direction) => {
        const input = star(7);
        const out = layoutBusinessBranches(
            input.group,
            input.ownership,
            input.edges,
            new Map([['0000', direction]])
        );
        const root = out.children!.find((n) => n.id === '0000')!;
        for (const node of out.children!.filter((n) => n.id !== root.id)) {
            if (direction.x < 0)
                expect(node.x!).toBeGreaterThanOrEqual(root.x! + root.width!);
            if (direction.x > 0)
                expect(node.x! + node.width!).toBeLessThanOrEqual(root.x!);
            if (direction.y < 0)
                expect(node.y!).toBeGreaterThanOrEqual(root.y! + root.height!);
            if (direction.y > 0)
                expect(node.y! + node.height!).toBeLessThanOrEqual(root.y!);
        }
    }
);
