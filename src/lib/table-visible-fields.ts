import type { DBField } from './domain/db-field';
import { TABLE_MINIMIZED_FIELDS } from './domain/db-table';

// Shared by editor and read-only previews. Preserve source order after giving
// PK/FK columns priority; never pretend an omitted field has a visible row.
export function tableVisibleFields(
    fields: DBField[],
    expanded: boolean,
    relatedFieldIds: ReadonlySet<string>
) {
    if (expanded || fields.length <= TABLE_MINIMIZED_FIELDS) return fields;
    const required = fields
        .filter((f) => f.primaryKey || relatedFieldIds.has(f.id))
        .slice(0, TABLE_MINIMIZED_FIELDS);
    const selected = new Set([
        ...required,
        ...fields
            .filter((f) => !f.primaryKey && !relatedFieldIds.has(f.id))
            .slice(0, TABLE_MINIMIZED_FIELDS - required.length),
    ]);
    return fields.filter((f) => selected.has(f));
}

export function nearestHorizontalSides(
    sourceLeft: number,
    sourceRight: number,
    targetLeft: number,
    targetRight: number
): { sourceSide: 'left' | 'right'; targetSide: 'left' | 'right' } {
    const choices = [
        {
            sourceSide: 'left',
            targetSide: 'left',
            distance: Math.abs(sourceLeft - targetLeft),
        },
        {
            sourceSide: 'left',
            targetSide: 'right',
            distance: Math.abs(sourceLeft - targetRight),
        },
        {
            sourceSide: 'right',
            targetSide: 'left',
            distance: Math.abs(sourceRight - targetLeft),
        },
        {
            sourceSide: 'right',
            targetSide: 'right',
            distance: Math.abs(sourceRight - targetRight),
        },
    ] as const;
    return choices.reduce((best, item) =>
        item.distance < best.distance ? item : best
    );
}
