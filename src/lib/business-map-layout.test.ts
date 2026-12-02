import { expect, it } from 'vitest';
import { placeBusinessGraph } from './business-map-layout';
it('places each owned subtree before another root can occupy its nearby slots', () => {
    const boxes = [
        { id: 'root-a', root: true },
        { id: 'root-b', root: true },
        { id: 'detail-a', anchor: 'root-a' },
        { id: 'detail-b', anchor: 'root-b' },
    ].map((b) => ({ ...b, width: 224, height: 300 }));
    const map = placeBusinessGraph(
        boxes,
        [{ source: 'root-a', target: 'root-b', weight: 1 }],
        80
    );
    const order = [...map.keys()];
    expect(order.indexOf('detail-a')).toBeLessThan(order.indexOf('root-b'));
    for (const suffix of ['a', 'b']) {
        const root = map.get('root-' + suffix)!,
            detail = map.get('detail-' + suffix)!;
        expect(
            Math.max(
                0,
                detail.x - root.x - root.width,
                root.x - detail.x - detail.width,
                detail.y - root.y - root.height,
                root.y - detail.y - detail.height
            )
        ).toBe(80);
    }
});
it('keeps 1000 differently sized tables collision-free in a single domain', () => {
    const boxes = Array.from({ length: 1000 }, (_, i) => ({
        id: String(i).padStart(4, '0'),
        width: i % 2 ? 450 : 224,
        height: 42 + (i % 25) * 32,
        root: i === 0,
        anchor: i > 0 ? '0000' : null,
    }));
    const placed = [
        ...placeBusinessGraph(
            boxes,
            boxes
                .slice(1)
                .map((b) => ({ source: '0000', target: b.id, weight: 1 })),
            80
        ).values(),
    ];
    expect(placed).toHaveLength(1000);
    let collision = false;
    for (let i = 0; i < placed.length; i++)
        for (let j = i + 1; j < placed.length; j++) {
            const a = placed[i],
                b = placed[j];
            if (
                a.x < b.x + b.width &&
                a.x + a.width > b.x &&
                a.y < b.y + b.height &&
                a.y + a.height > b.y
            )
                collision = true;
        }
    expect(collision).toBe(false);
});
