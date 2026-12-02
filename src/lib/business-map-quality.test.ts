import { expect, it } from 'vitest';
import { measureBusinessMap } from './business-map-quality';
const pair = (swap = false) => [
    {
        id: 'left',
        x: 0,
        y: 0,
        width: 220,
        height: 500,
        children: [
            { id: 'a', x: 40, y: 40, width: 100, height: 100 },
            { id: 'c', x: 40, y: 340, width: 100, height: 100 },
        ],
    },
    {
        id: 'right',
        x: 700,
        y: 0,
        width: 220,
        height: 500,
        children: [
            { id: 'b', x: 40, y: swap ? 340 : 40, width: 100, height: 100 },
            { id: 'd', x: 40, y: swap ? 40 : 340, width: 100, height: 100 },
        ],
    },
];
it('scores actual FK lane contention and long detours above aligned neighbor entries', () => {
    const links = [
        { source: 'a', target: 'b', weight: 1 },
        { source: 'c', target: 'd', weight: 1 },
    ];
    const aligned = measureBusinessMap(pair(), links),
        crossed = measureBusinessMap(pair(true), links);
    expect(aligned.score).toBeLessThan(crossed.score);
    expect(crossed.sharedLaneLength).toBeGreaterThan(aligned.sharedLaneLength);
    const far = pair();
    far[1].x = 7000;
    expect(measureBusinessMap(far, links).meanLinkLength).toBeGreaterThan(
        aligned.meanLinkLength
    );
});
it('rejects overlapping tables and prefers compact proportions without forcing a hard ratio', () => {
    const overlapping = pair();
    overlapping[1].x = 0;
    expect(measureBusinessMap(overlapping, []).score).toBe(Infinity);
    const compact = pair(),
        vertical = pair();
    vertical[1].x = 0;
    vertical[1].y = 3000;
    expect(measureBusinessMap(compact, []).score).toBeLessThan(
        measureBusinessMap(vertical, []).score
    );
});

it('uses supplied field-port routes instead of the estimated center paths', () => {
    const links = [{ id: 'fk', source: 'a', target: 'b', weight: 1 }];
    const estimated = measureBusinessMap(pair(), links);
    const routed = measureBusinessMap(
        pair(),
        links,
        1.6,
        new Map([
            [
                'fk',
                [
                    { x: 140, y: 90 },
                    { x: 140, y: -1000 },
                    { x: 740, y: -1000 },
                    { x: 740, y: 90 },
                ],
            ],
        ])
    );
    expect(routed.meanLinkLength).toBeGreaterThan(estimated.meanLinkLength);
    expect(routed.score).toBeGreaterThan(estimated.score);
});
