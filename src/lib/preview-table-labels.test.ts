import { expect, it } from 'vitest';
import { previewTableLabels } from './preview-table-labels';
const table = (id: string, x = 80, y = 100) => ({
    id,
    name: id,
    schema: 'public',
    x,
    y,
    width: 300,
    height: 150,
});
const viewport = { width: 960, height: 400 };
it('keeps a 3% overview free of table labels and reveals readable names after zooming', () => {
    const tables = [table('users')];
    expect(
        previewTableLabels(
            tables,
            { x: 0, y: 0, width: 32000, height: 13333 },
            viewport
        )
    ).toEqual([]);
    const labels = previewTableLabels(
        tables,
        { x: 0, y: 0, ...viewport },
        viewport
    );
    expect(labels[0]).toMatchObject({ id: 'users', text: 'users' });
    expect(labels[0].y).toBeGreaterThan(tables[0].y);
    expect(labels[0].y + labels[0].height).toBeLessThan(
        tables[0].y + tables[0].height
    );
});
it('avoids table, note, heading and label collisions without shifting geometry', () => {
    const tables = [
        table('one'),
        table('two', 400, 100),
        table('three', 720, 100),
    ];
    const before = structuredClone(tables);
    const labels = previewTableLabels(
        tables,
        { x: 0, y: 0, ...viewport },
        viewport,
        [{ x: 400, y: 100, width: 300, height: 150 }]
    );
    expect(labels.map((l) => l.id)).toEqual(['one', 'three']);
    expect(tables).toEqual(before);
    expect(
        previewTableLabels(
            [...tables].reverse(),
            { x: 0, y: 0, ...viewport },
            viewport,
            [{ x: 400, y: 100, width: 300, height: 150 }]
        )
    ).toEqual(labels);
});
it('wraps complete unicode names inside the table and suppresses offscreen labels', () => {
    const long = { ...table('long'), name: '학생교육이력이름'.repeat(4) };
    const labels = previewTableLabels(
        [long, table('offscreen', -1000)],
        { x: 0, y: 0, ...viewport },
        viewport
    );
    expect(labels).toHaveLength(1);
    expect(labels[0].lines.join('')).toBe(long.name);
    expect(labels[0].lines.length).toBeGreaterThan(1);
    expect(labels[0].fullName).toBe('public.' + long.name);
    expect(labels[0].width).toBeLessThan(long.width);
});
it('suppresses names inside overlapping tables rather than covering another table', () => {
    const labels = previewTableLabels(
        [table('back', 80, 50), table('front', 90, 120)],
        { x: 0, y: 0, ...viewport },
        viewport
    );
    expect(labels).toEqual([]);
});

it('shows table names first and qualifies only names duplicated across schemas', () => {
    const labels = previewTableLabels(
        [
            { ...table('first', 20), name: 'users', schema: 'public' },
            { ...table('second', 370), name: 'users', schema: 'archive' },
            { ...table('third', 20, 300), name: 'orders', schema: 'public' },
        ],
        { x: 0, y: 0, ...viewport },
        viewport
    );
    expect(labels.map((l) => l.text)).toEqual([
        'public.users',
        'archive.users',
        'orders',
    ]);
    expect(labels[2].fullName).toBe('public.orders');
});

it('distinguishes long names with the same prefix without ellipsis at intermediate zoom', () => {
    const names = [
        'job_posting_position_compensations',
        'job_posting_position_employment_options',
    ];
    const labels = previewTableLabels(
        names.map((name, i) => ({
            ...table(String(i), 40 + i * 350, 40),
            name,
            height: 400,
        })),
        { x: 0, y: 0, width: 2000, height: 833 },
        viewport
    );
    expect(labels).toHaveLength(2);
    expect(labels.map((l) => l.lines.join(''))).toEqual(names);
    for (const label of labels) {
        expect(label.lines.length).toBeGreaterThan(1);
        expect(label.fontSize).toBeGreaterThanOrEqual(10);
        expect(label.text).not.toContain('…');
    }
});

it('uses only the header band when fields are visible and waits for more zoom if a full name cannot fit', () => {
    const value = {
        ...table('job_posting_position_compensations'),
        labelHeight: 38,
    };
    const labels = previewTableLabels(
        [value],
        { x: 0, y: 0, ...viewport },
        viewport
    );
    expect(labels).toHaveLength(1);
    expect(labels[0].lines.join('')).toBe(value.name);
    expect(labels[0].y + labels[0].height).toBeLessThanOrEqual(value.y + 38);
    expect(
        previewTableLabels(
            [{ ...value, name: 'extremely_long_name_'.repeat(30) }],
            { x: 0, y: 0, ...viewport },
            viewport
        )
    ).toEqual([]);
});

it('keeps a typical long name readable when field rows first appear at 65% zoom', () => {
    const value = {
        ...table('job_posting_position_compensations'),
        height: 200,
        labelHeight: 46,
    };
    const labels = previewTableLabels(
        [value],
        {
            x: 0,
            y: 0,
            width: viewport.width / 0.65,
            height: viewport.height / 0.65,
        },
        viewport
    );
    expect(labels).toHaveLength(1);
    expect(labels[0].lines.join('')).toBe(value.name);
    expect(labels[0].y + labels[0].height).toBeLessThanOrEqual(
        (value.y + 46) * 0.65
    );
});
