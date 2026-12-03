import { expect, it } from 'vitest';
import {
    allocateDomainColors,
    domainColorDistance,
    spatialDomainNeighbors,
    taxonomyColor,
} from './domain-colors';

it('gives a few domains clearly different colors rather than neighboring reds and pinks', () => {
    const colors = [
        ...allocateDomainColors([
            'identity',
            'education',
            'jobs',
            'billing',
        ]).values(),
    ];
    for (let i = 0; i < colors.length; i++)
        for (let j = i + 1; j < colors.length; j++)
            expect(domainColorDistance(colors[i], colors[j])).toBeGreaterThan(
                0.18
            );
    expect(colors).not.toContain(taxonomyColor);
});

it('prioritizes color separation from neighboring domains when the palette gets crowded', () => {
    const fixed = allocateDomainColors(
        Array.from({ length: 12 }, (_, index) => `d${index}`)
    );
    const baseline = allocateDomainColors(['new'], { fixed }).get('new')!;
    let improvements = 0;
    for (const [nearby, color] of fixed) {
        const chosen = allocateDomainColors(['new'], {
            fixed,
            neighbors: new Map([['new', new Map([[nearby, 1]])]]),
        }).get('new')!;
        if (
            domainColorDistance(chosen, color) >
            domainColorDistance(baseline, color) + 0.02
        )
            improvements++;
        expect([...fixed.values()]).not.toContain(chosen);
    }
    expect(improvements).toBeGreaterThan(0);
});

it('keeps saved colors unchanged and supplies deterministic unique colors for 40 domains', () => {
    const ids = Array.from({ length: 40 }, (_, index) => `domain-${index}`);
    const colors = allocateDomainColors(ids);
    expect(new Set(colors.values()).size).toBe(40);
    for (const color of colors.values()) expect(color).toMatch(/^#[\da-f]{6}$/);
    expect(allocateDomainColors([...ids].reverse())).toEqual(colors);
    const fixed = new Map([
        ['existing', '#FF6B8A'],
        ['taxonomy-only', '#3b82f6'],
    ]);
    const added = allocateDomainColors(['new'], { fixed });
    expect(added.get('existing')).toBe('#FF6B8A');
    expect(added.get('taxonomy-only')).toBe('#3b82f6');
    expect(
        [...fixed.values()].map((color) => color.toLowerCase())
    ).not.toContain(added.get('new'));
});

it('uses the closest domain member rather than a distant centroid for neighborhood priority', () => {
    const boxes = [
        { domainId: 'long-domain', x: 0, y: 0, width: 300, height: 150 },
        { domainId: 'long-domain', x: 10000, y: 0, width: 300, height: 150 },
        { domainId: 'near', x: 340, y: 0, width: 300, height: 150 },
        { domainId: 'far', x: 5000, y: 0, width: 300, height: 150 },
    ];
    const weights = spatialDomainNeighbors(boxes);
    expect(weights.get('long-domain')!.get('near')).toBeGreaterThan(
        weights.get('long-domain')!.get('far')!
    );
    expect(weights.get('near')!.get('long-domain')).toBe(
        weights.get('long-domain')!.get('near')
    );
});
