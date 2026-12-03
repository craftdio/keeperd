import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DomainLayoutPreview } from './domain-layout-preview';
import type { DBTable } from '@/lib/domain/db-table';
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));
it('reveals names inside each table on zoom, keeps the overview clean and never mutates candidate coordinates', () => {
    const tables: DBTable[] = [
        {
            id: 'users',
            name: 'users',
            schema: 'public',
            x: 0,
            y: 0,
            color: '#6366f1',
            width: 300,
            fields: [],
            indexes: [],
            isView: false,
            createdAt: 0,
        },
    ];
    const before = structuredClone(tables);
    const { container } = render(
        <DomainLayoutPreview
            tables={tables}
            relationships={[]}
            areas={[
                {
                    id: 'frame',
                    name: 'Frame',
                    x: -16000,
                    y: -5000,
                    width: 32000,
                    height: 10000,
                    color: '#6366f1',
                },
            ]}
            notes={[]}
            clusters={[]}
            domains={[]}
            colors={new Map()}
        />
    );
    const map = screen.getByTestId('domain-layout-map');
    for (let i = 0; i < 20; i++)
        fireEvent.click(
            screen.getByRole('button', {
                name: 'ai_domain_layout.preview_zoom_out',
            })
        );
    expect(
        container.querySelectorAll('[data-preview-table-label]')
    ).toHaveLength(0);
    for (let i = 0; i < 20; i++)
        fireEvent.click(
            screen.getByRole('button', {
                name: 'ai_domain_layout.preview_zoom_in',
            })
        );
    expect(
        container.querySelector('[data-preview-table-label="users"]')
    ).toHaveTextContent('public.users');
    const label = container.querySelector(
        '[data-preview-table-label="users"]'
    )!;
    expect(label.closest('[data-preview-table]')).toHaveAttribute(
        'data-preview-table',
        'users'
    );
    expect(label.closest('[clip-path]')).toBeTruthy();
    expect(label.querySelector('tspan')).toHaveTextContent('users');
    fireEvent.keyDown(map, { key: '0' });
    expect(tables).toEqual(before);
    expect(
        container.querySelector('[data-preview-table="users"]')
    ).toHaveAttribute('data-x', '0');
});

it.each([100000, -100000])(
    'fits translated content at %i without including an empty world origin',
    (offset) => {
        const tables: DBTable[] = [
            {
                id: 'table',
                name: 'table',
                x: offset,
                y: offset,
                color: '#6366f1',
                width: 300,
                fields: [],
                indexes: [],
                isView: false,
                createdAt: 0,
            },
        ];
        render(
            <DomainLayoutPreview
                tables={tables}
                relationships={[]}
                areas={[]}
                notes={[]}
                clusters={[]}
                domains={[]}
                colors={new Map()}
            />
        );
        const [x, y, width, height] = screen
            .getByTestId('domain-layout-map')
            .getAttribute('viewBox')!
            .split(' ')
            .map(Number);
        expect(width).toBeLessThan(2000);
        expect(height).toBeLessThan(2000);
        expect(x).toBeLessThan(offset);
        expect(x + width).toBeGreaterThan(offset + 300);
        expect(y).toBeLessThan(offset);
        expect(Math.abs(x - offset)).toBeLessThan(1000);
        expect(Math.abs(y - offset)).toBeLessThan(1000);
    }
);
