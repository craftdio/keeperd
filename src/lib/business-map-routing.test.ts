import { it, expect } from 'vitest';
import {
    adaptBusinessRoute,
    validRouteSeeds,
    routeFixedGeometry,
    routeIsClear,
} from './business-map-routing';
it('keeps straight routes direct, uses a live fallback during drag, and retains unaffected seeds', () => {
    const route = {
        id: 'e',
        sourceSide: 'right' as const,
        targetSide: 'left' as const,
        points: [
            { x: 100, y: 50 },
            { x: 300, y: 50 },
        ],
    };
    expect(
        adaptBusinessRoute(route, { x: 100, y: 50 }, { x: 300, y: 50 })
    ).toEqual(route.points);
    expect(
        adaptBusinessRoute(route, { x: 100, y: 500 }, { x: 300, y: 50 })
    ).toBeUndefined();
    const geometry = {
        boxes: [
            { id: 'a', x: 0, y: 0, width: 100, height: 100 },
            { id: 'b', x: 300, y: 0, width: 100, height: 100 },
            { id: 'c', x: 1000, y: 1000, width: 100, height: 100 },
        ],
        edges: [
            { id: 'e', source: 'a', target: 'b', sourceY: 50, targetY: 50 },
        ],
    };
    expect(validRouteSeeds(geometry, [route])).toEqual([route]);
    geometry.boxes[2].x = 150;
    geometry.boxes[2].y = 0;
    expect(validRouteSeeds(geometry, [route])).toEqual([]);
});

it('keeps preserved routes and chooses a different clear lane for an unrelated FK', () => {
    const geometry = {
        boxes: [
            { id: 'a', x: 0, y: 0, width: 100, height: 100 },
            { id: 'b', x: 600, y: 300, width: 100, height: 100 },
            { id: 'c', x: 0, y: 300, width: 100, height: 100 },
            { id: 'd', x: 600, y: 0, width: 100, height: 100 },
        ],
        edges: [
            { id: 'new', source: 'c', target: 'd', sourceY: 350, targetY: 50 },
            {
                id: 'saved',
                source: 'a',
                target: 'b',
                sourceY: 50,
                targetY: 350,
            },
        ],
    };
    const saved = {
        id: 'saved',
        sourceSide: 'right' as const,
        targetSide: 'left' as const,
        points: [
            { x: 100, y: 50 },
            { x: 350, y: 50 },
            { x: 350, y: 350 },
            { x: 600, y: 350 },
        ],
    };
    const result = routeFixedGeometry(geometry, undefined, [saved]);
    expect(result[1]).toEqual(saved);
    expect(result[0].points.slice(1, -1).every((p) => p.x !== 350)).toBe(true);
    for (let i = 0; i < result.length; i++) {
        const r = result[i],
            e = geometry.edges[i];
        expect(r.obstructed).not.toBe(true);
        expect(routeIsClear(r.points, geometry.boxes, e.source, e.target)).toBe(
            true
        );
        const first = r.points[1].x - r.points[0].x;
        expect(r.sourceSide === 'left' ? first <= 0 : first >= 0).toBe(true);
        const last = r.points.at(-2)!.x - r.points.at(-1)!.x;
        expect(r.targetSide === 'left' ? last <= 0 : last >= 0).toBe(true);
    }
});

it('invalidates only paths obstructed by the changed table, retaining other routed edges', () => {
    const route = {
        id: 'e',
        sourceSide: 'right' as const,
        targetSide: 'left' as const,
        points: [
            { x: 100, y: 50 },
            { x: 300, y: 50 },
        ],
    };
    const geometry = {
        boxes: [
            { id: 'a', x: 0, y: 0, width: 100, height: 100 },
            { id: 'b', x: 300, y: 0, width: 100, height: 100 },
            { id: 'other', x: 1000, y: 1000, width: 100, height: 100 },
        ],
        edges: [
            { id: 'e', source: 'a', target: 'b', sourceY: 50, targetY: 50 },
        ],
    };
    const old = structuredClone(geometry);
    geometry.boxes[2].x = 1200;
    expect(validRouteSeeds(geometry, [route], old)).toEqual([route]);
    geometry.boxes[2].x = 150;
    geometry.boxes[2].y = 0;
    expect(validRouteSeeds(geometry, [route], old)).toEqual([]);
});
