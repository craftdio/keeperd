import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMetadata } from './metadata-normalize.mjs';
import { DatabaseSync } from 'node:sqlite';
import queries from './metadata-queries.mjs';

const metadata = (schema) => ({
    tables: [
        { schema, table: 'users' },
        { schema: 'other_branch', table: 'users' },
    ],
    columns: [
        {
            schema,
            table: 'users',
            name: 'tenant',
            type: 'int',
            ordinal_position: 1,
            nullable: false,
        },
        {
            schema,
            table: 'users',
            name: 'id',
            type: 'int',
            ordinal_position: 2,
            nullable: false,
        },
        {
            schema,
            table: 'users',
            name: 'name',
            type: 'varchar',
            character_maximum_length: '80',
            ordinal_position: 3,
            nullable: true,
            default: "'hello'",
        },
    ],
    pk_info: [{ schema, table: 'users', column: 'tenant, id' }],
    indexes: [1, 2].map((position) => ({
        schema,
        table: 'users',
        name: 'pk',
        column: position === 1 ? 'tenant' : 'id',
        index_type: 'btree',
        unique: 1,
        is_primary: 1,
        column_position: position,
    })),
    fk_info: [],
    views: [],
});

test('normalizes temporary namespaces consistently across branches without losing type length or composite keys', () => {
    const current = normalizeMetadata(metadata('branch'), {
        databaseType: 'mysql',
        database: 'branch',
    });
    const base = normalizeMetadata(metadata('base'), {
        databaseType: 'mysql',
        database: 'base',
    });
    assert.deepEqual(current, base);
    assert.equal(current.tables.length, 1);
    assert.equal(current.tables[0].schema, '');
    assert.equal(current.columns[2].type, 'varchar(80)');
    assert.equal(current.columns[0].unique, false);
    assert.equal(current.columns[1].unique, false);
    assert.equal(current.indexes[0].pk, true);
});

test('rejects incomplete metadata instead of publishing missing relationships', () => {
    const value = metadata('main');
    value.fk_info = [
        {
            schema: 'main',
            table: 'users',
            column: 'id',
            foreign_key_name: 'missing',
            reference_schema: 'main',
            reference_table: 'absent',
            reference_column: 'id',
        },
    ];
    assert.throws(
        () =>
            normalizeMetadata(value, {
                databaseType: 'mysql',
                database: 'main',
            }),
        /missing table/
    );
    assert.throws(
        () => normalizeMetadata({ ...value, columns: null }),
        /Invalid ChartDB metadata/
    );
});

test('preserves secondary indexes over PK columns without misclassifying them as primary', () => {
    const db = new DatabaseSync(':memory:');
    try {
        db.exec(`CREATE TABLE sample (a int, b int, PRIMARY KEY(a,b));
            CREATE INDEX sample_lookup ON sample(a,b);
            CREATE UNIQUE INDEX sample_unique ON sample(a,b);
            CREATE TABLE single (id INTEGER PRIMARY KEY);
            CREATE INDEX single_lookup ON single(id);`);
        const raw = normalizeMetadata(
            JSON.parse(
                db.prepare(queries.sqlite).get().metadata_json_to_import
            ),
            { databaseType: 'sqlite', database: 'test' }
        );
        const sample = raw.tables.find((t) => t.name === 'sample');
        const indexes = raw.indexes.filter((i) => i.oid === sample.oid);
        assert.equal(indexes.filter((i) => i.pk).length, 1);
        assert.equal(indexes.find((i) => i.name === 'sample_lookup').pk, false);
        assert.equal(indexes.find((i) => i.name === 'sample_unique').pk, false);
        assert.equal(
            indexes.find((i) => i.name === 'sample_unique').unique,
            true
        );
        assert.equal(
            raw.indexes.find((i) => i.name === 'single_lookup').pk,
            false
        );
    } finally {
        db.close();
    }
});

test('omits whole expression indexes without inferring uniqueness from the remaining columns', () => {
    const value = metadata('main');
    value.indexes.push(
        {
            schema: 'main',
            table: 'users',
            name: 'expression',
            column: 'name',
            unique: true,
            column_position: 1,
        },
        {
            schema: 'main',
            table: 'users',
            name: 'expression',
            column: 'SYS_NC00007$',
            unique: true,
            column_position: 2,
        }
    );
    const raw = normalizeMetadata(value, {
        databaseType: 'mysql',
        database: 'main',
    });
    assert.equal(
        raw.indexes.some((i) => i.name === 'expression'),
        false
    );
    assert.equal(raw.columns.find((c) => c.name === 'name').unique, false);
    assert.equal(raw.indexes.find((i) => i.name === 'pk').pk, true);
});

test('Oracle identity fields compare equally across temporary users without exposing generated sequence defaults', () => {
    const normalize = (database, sequence) => {
        const value = metadata(database);
        value.tables = value.tables.filter((t) => t.schema === database);
        value.columns[1].is_identity = true;
        value.columns[1].default = `"${database}"."${sequence}".nextval`;
        return normalizeMetadata(value, { databaseType: 'oracle', database });
    };
    const current = normalize('KEEPERD_CURRENT', 'ISEQ$$_123');
    const base = normalize('KEEPERD_BASE', 'ISEQ$$_456');
    assert.deepEqual(current, base);
    assert.equal(current.columns[1].increment, true);
    assert.equal(current.columns[1].default, null);
    assert.equal(current.columns[2].default, "'hello'");
});
