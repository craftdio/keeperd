import { expect, it } from 'vitest';
import type { DBField } from './domain/db-field';
import {
    tableVisibleFields,
    nearestHorizontalSides,
} from './table-visible-fields';
it('keeps late foreign-key columns visible in their original order, with stable collapsed limits', () => {
    const fields = Array.from({ length: 15 }, (_, i) => ({
        id: String(i),
        name: 'f' + i,
        primaryKey: i === 0,
    })) as DBField[];
    const visible = tableVisibleFields(fields, false, new Set(['13', '14']));
    expect(visible.map((f) => f.id)).toEqual([
        '0',
        '1',
        '2',
        '3',
        '4',
        '5',
        '6',
        '7',
        '13',
        '14',
    ]);
    expect(tableVisibleFields(fields, true, new Set())).toBe(fields);
    expect(
        tableVisibleFields(fields, false, new Set(fields.map((f) => f.id)))
    ).toHaveLength(10);
});
it('routes vertical pairs on the same side and horizontal neighbors on facing sides', () => {
    expect(nearestHorizontalSides(0, 224, 0, 224)).toMatchObject({
        sourceSide: 'left',
        targetSide: 'left',
    });
    expect(nearestHorizontalSides(0, 224, 304, 528)).toMatchObject({
        sourceSide: 'right',
        targetSide: 'left',
    });
    expect(nearestHorizontalSides(304, 528, 0, 224)).toMatchObject({
        sourceSide: 'left',
        targetSide: 'right',
    });
});
