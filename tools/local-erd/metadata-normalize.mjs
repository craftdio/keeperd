// Adapt ChartDB Smart Query output to the common Sync snapshot shape.
const truthy = (value) => value === true || value === 1 || value === 'true';
const key = (schema, table) => JSON.stringify([schema ?? '', table]);

export function normalizeMetadata(metadata, { databaseType, database } = {}) {
    for (const name of [
        'tables',
        'columns',
        'indexes',
        'pk_info',
        'fk_info',
        'views',
    ])
        if (!Array.isArray(metadata[name]))
            throw new Error(`Invalid ChartDB metadata: ${name}`);
    // Some Smart Queries inspect all namespaces. Never mix branch databases.
    const scoped = ['mysql', 'mariadb', 'clickhouse'].includes(databaseType);
    if (scoped || databaseType === 'oracle') {
        // A temporary DB/user is an execution namespace, not a logical schema.
        // Remove it consistently so branch/base comparisons match by table name.
        metadata = Object.fromEntries(
            Object.entries(metadata).map(([name, value]) => [
                name,
                Array.isArray(value)
                    ? value
                          .filter((row) => !scoped || row.schema === database)
                          .map((row) => ({
                              ...row,
                              schema: '',
                              ...(row.reference_schema?.toLowerCase() ===
                              database?.toLowerCase()
                                  ? { reference_schema: '' }
                                  : {}),
                          }))
                    : value,
            ])
        );
    }
    const viewKeys = new Set(
        metadata.views.map((v) => key(v.schema, v.view_name))
    );
    const tables = metadata.tables
        .filter(
            (t) =>
                ![
                    'flyway_schema_history',
                    'alembic_version',
                    'atlas_schema_revisions',
                    'sqlite_sequence',
                ].includes(t.table)
        )
        .map((t) => ({
            oid: key(t.schema, t.table),
            schema: t.schema ?? '',
            name: t.table,
            relkind: viewKeys.has(key(t.schema, t.table)) ? 'v' : 'r',
            comments: t.comment,
        }));
    const tableIds = new Set(tables.map((t) => t.oid));
    const primaryKeys = new Map();
    for (const p of metadata.pk_info) {
        const oid = key(p.schema, p.table);
        if (!primaryKeys.has(oid)) primaryKeys.set(oid, new Set());
        // SQLite's query aggregates composite PK names in one row.
        const names = metadata.columns
            .filter((c) => key(c.schema, c.table) === oid)
            .map((c) => c.name);
        const parts = names.includes(p.column)
            ? [p.column]
            : p.column.split(',');
        for (const part of parts) {
            let name = part.trim();
            // CockroachDB includes ordering in pg_get_constraintdef output.
            if (!names.includes(name))
                name = name
                    .replace(/\s+(?:ASC|DESC)$/i, '')
                    .replace(/^"(.*)"$/, '$1');
            if (!names.includes(name))
                throw new Error(
                    'ChartDB primary key references a missing column'
                );
            primaryKeys.get(oid).add(name);
        }
    }
    const groupedIndexes = new Map();
    for (const i of metadata.indexes) {
        const oid = key(i.schema, i.table);
        if (!tableIds.has(oid)) continue;
        const indexKey = JSON.stringify([oid, i.name]);
        if (!groupedIndexes.has(indexKey)) groupedIndexes.set(indexKey, []);
        groupedIndexes.get(indexKey).push(i);
    }
    // Expression/DESC indexes can reference catalog-only hidden columns. The
    // field-based ERD model cannot represent them: omit the whole index, not
    // just its missing components (which could falsely imply uniqueness).
    for (const [name, items] of groupedIndexes)
        if (
            items.some(
                (i) =>
                    !metadata.columns.some(
                        (c) =>
                            key(c.schema, c.table) === key(i.schema, i.table) &&
                            c.name === i.column
                    )
            )
        )
            groupedIndexes.delete(name);
    const columns = metadata.columns
        .filter((c) => tableIds.has(key(c.schema, c.table)))
        .sort((a, b) => a.ordinal_position - b.ordinal_position)
        .map((c, index) => {
            const oid = key(c.schema, c.table),
                pk = primaryKeys.get(oid);
            let type = c.type;
            const length = Number(c.character_maximum_length);
            if (!type.includes('(') && length > 0 && /char|binary/i.test(type))
                type += `(${length})`;
            if (
                !type.includes('(') &&
                /^(?:decimal|numeric|number)$/i.test(type) &&
                c.precision?.precision != null
            )
                type += `(${c.precision.precision},${c.precision.scale ?? 0})`;
            return {
                oid,
                num: index + 1,
                name: c.name,
                type: type + (truthy(c.is_array) ? '[]' : ''),
                pk: pk?.has(c.name) ?? false,
                unique:
                    databaseType !== 'clickhouse' &&
                    ((pk?.size === 1 && pk.has(c.name)) ||
                        [...groupedIndexes.values()].some(
                            (items) =>
                                items.length === 1 &&
                                key(items[0].schema, items[0].table) === oid &&
                                items[0].column === c.name &&
                                truthy(items[0].unique)
                        )),
                nullable: truthy(c.nullable),
                increment: truthy(c.is_identity),
                // Oracle identity defaults contain temporary schema names and
                // generated ISEQ$$_ identifiers; increment already models it.
                default:
                    databaseType === 'oracle' && truthy(c.is_identity)
                        ? null
                        : c.default,
                comments: c.comment,
            };
        });
    const column = (oid, name) => {
        const found = columns.find((c) => c.oid === oid && c.name === name);
        if (!found)
            throw new Error('ChartDB metadata references a missing column');
        return found.num;
    };
    const indexes = [...groupedIndexes.values()].map((items) => {
        items.sort((a, b) => a.column_position - b.column_position);
        const i = items[0],
            oid = key(i.schema, i.table);
        return {
            oid,
            name: i.name,
            unique: truthy(i.unique),
            type: i.index_type,
            // Matching column sets also occur in ordinary/secondary unique
            // indexes. Only the database catalog identifies the actual PK.
            pk: truthy(i.is_primary),
            fields: items.map((item) => column(oid, item.column)),
        };
    });
    const foreignKeys = new Map();
    for (const f of metadata.fk_info) {
        const source = key(f.schema, f.table),
            target = key(f.reference_schema ?? f.schema, f.reference_table);
        if (!tableIds.has(source)) continue;
        if (!tableIds.has(target))
            throw new Error('ChartDB metadata references a missing table');
        const fkKey = JSON.stringify([source, f.foreign_key_name]);
        if (!foreignKeys.has(fkKey))
            foreignKeys.set(fkKey, {
                source,
                target,
                name: f.foreign_key_name,
                sources: [],
                targets: [],
            });
        const fk = foreignKeys.get(fkKey);
        if (fk.target !== target)
            throw new Error('Inconsistent foreign key metadata');
        fk.sources.push(column(source, f.column));
        fk.targets.push(column(target, f.reference_column));
    }
    return {
        tables,
        columns,
        indexes,
        foreignKeys: [...foreignKeys.values()],
        checks: (metadata.check_constraints ?? [])
            .filter((c) => tableIds.has(key(c.schema, c.table)))
            .map((c, index) => ({
                oid: key(c.schema, c.table),
                name: `check_${index}`,
                expression: c.expression,
            })),
    };
}
