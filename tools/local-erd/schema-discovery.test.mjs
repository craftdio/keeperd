import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectSchemaSource, isSchemaInputFile } from './schema-replay.mjs';

const table = 'CREATE TABLE users (id bigint PRIMARY KEY);';
const source = (files, choice) =>
    selectSchemaSource(new Map(Object.entries(files)), '', choice);
const candidates = (files) => {
    try {
        source(files);
        assert.fail('Expected a schema choice');
    } catch (error) {
        assert.equal(error.code, 'SCHEMA_SELECTION_REQUIRED');
        return error.candidates;
    }
};

test('finds SQL at arbitrary depths and ignores incidental SQL and dependencies', () => {
    assert.equal(
        source({ 'backend/database/schema.sql': table }).path,
        'backend/database/*.sql'
    );
    assert.deepEqual(
        source({ 'schema/users.sql': table, 'tests/fixtures/wrong.sql': table })
            .files,
        ['schema/users.sql']
    );
    assert.equal(isSchemaInputFile('api/atlas.hcl'), true);
    assert.equal(isSchemaInputFile('node_modules/foo/schema.sql'), false);
    assert.equal(isSchemaInputFile('api/.git/evil.sql'), false);
    assert.throws(
        () => source({ 'queries/report.sql': 'SELECT * FROM users;' }),
        { code: 'SCHEMA_SOURCE_NOT_FOUND' }
    );
});

test('reads Atlas schema blocks, static src lists and relative paths without running expressions', () => {
    const files = {
        'backend/atlas.hcl': `# src = "file://wrong"
        env "local" {
            url = getenv("DATABASE_URL")
            schema { src = ["file://schema/users.sql", "file://schema/roles.sql"] }
            migration { dir = "file://migrations" }
        }`,
        'backend/schema/users.sql': table,
        'backend/schema/roles.sql': 'CREATE TABLE roles(id bigint);',
        'backend/migrations/01.sql': 'DO NOT REPLAY MIGRATIONS',
    };
    const result = source(
        files,
        'atlas:atlas-schema:backend/schema/roles.sql|backend/schema/users.sql'
    );
    assert.deepEqual(result.files, [
        'backend/schema/roles.sql',
        'backend/schema/users.sql',
    ]);
    assert.match(result.evidence, /backend\/atlas.hcl · local/);
    assert.equal(
        source({
            'backend/atlas.hcl':
                'env "dev" { src = "file://../shared/schema.sql" }',
            'shared/schema.sql': table,
        }).files[0],
        'shared/schema.sql'
    );
});

test('deduplicates environments, prefers a declaration over its sibling migrations', () => {
    assert.equal(
        source({
            'atlas.hcl':
                'env "dev" {src="file://schema"} env "prod" {src="file://schema"}',
            'schema/users.sql': table,
        }).kind,
        'atlas-schema'
    );
    assert.equal(
        source({
            'api/schema/users.sql': table,
            'api/migrations/01.sql': table,
        }).kind,
        'atlas-schema'
    );
    assert.equal(
        source({
            'api/migrations/001.sql': table,
            'api/migrations/002.sql': 'ALTER TABLE users ADD COLUMN name text;',
        }).kind,
        'sql-migrations'
    );
});

test('asks for distinct services and validates choices against the current inputs', () => {
    const files = {
        'api/schema/users.sql': table,
        'admin/schema/users.sql': table,
    };
    const choices = candidates(files);
    assert.equal(choices.length, 2);
    const api = choices.find((choice) => choice.path.startsWith('api/'));
    assert.deepEqual(source(files, api.id).files, ['api/schema/users.sql']);
    assert.equal(
        source({ ...files, 'api/schema/roles.sql': table }, api.id).files
            .length,
        2
    );
    assert.throws(() => source({ 'admin/schema/users.sql': table }, api.id), {
        code: 'SCHEMA_SELECTION_STALE',
    });
    assert.throws(() => source(files, '../../outside.sql'), {
        code: 'SCHEMA_SELECTION_STALE',
    });
});

test('asks for distinct Atlas inputs, with no SQL contents exposed in the candidates', () => {
    const choices = candidates({
        'atlas.hcl':
            'env "a" {src="file://a.sql"} env "b" {src="file://b.sql"}',
        'a.sql': table,
        'b.sql': table,
    });
    assert.equal(choices.length, 2);
    assert.equal(choices[0].files, 1);
    assert.ok(!JSON.stringify(choices).includes('CREATE TABLE'));
});

test('does not silently fall back from dynamic, invalid or unsupported Atlas inputs', () => {
    for (const config of [
        'env "dev" { src = var.schema }',
        'env "dev" { src = data.external_schema.app.url }',
        'env "dev" { src = "file://${var.path}" }',
        'env "dev" { src = "file://../../outside.sql" }',
        'env "dev" { src = "file:///etc/schema.sql" }',
        'env "dev" { src = "file://missing.sql" }',
        'env "dev" { src = "file://schema.hcl" }',
        'env "dev" { src = "file://db/schema" dev = "docker://unsupported/8/dev" }',
    ])
        assert.throws(
            () =>
                source({
                    'atlas.hcl': config,
                    'db/schema/users.sql': table,
                    'schema.hcl': 'schema "public" {}',
                }),
            { code: 'SCHEMA_CONFIGURATION_MISSING' },
            config
        );
});

test('does not guess a declaration when change SQL is mixed in', () => {
    assert.throws(
        () =>
            source({
                'database/users.sql': table,
                'database/change.sql':
                    'ALTER TABLE users ADD COLUMN name text;',
            }),
        { code: 'SCHEMA_CONFIGURATION_MISSING' }
    );
});

test('deduplicates equivalent configured paths and does not merge unrelated nested SQL', () => {
    assert.equal(
        source({
            'atlas.hcl':
                'env "a" {src="file://schema"} env "b" {src="file://./schema/"}',
            'schema/users.sql': table,
        }).files.length,
        1
    );
    const choices = candidates({
        'database/users.sql': table,
        'database/admin/tables.sql': table,
    });
    assert.equal(choices.length, 2);
    assert.ok(choices.every((choice) => choice.files === 1));
});

test('orders numbered migrations naturally and excludes paired down migrations', () => {
    const result = source({
        'backend/migrations/1.up.sql': table,
        'backend/migrations/2.up.sql':
            'ALTER TABLE users ADD COLUMN name text;',
        'backend/migrations/10.up.sql':
            'ALTER TABLE users ADD COLUMN title text;',
        'backend/migrations/1.down.sql': 'DROP TABLE users;',
    });
    assert.deepEqual(result.files, [
        'backend/migrations/1.up.sql',
        'backend/migrations/2.up.sql',
        'backend/migrations/10.up.sql',
    ]);
});

test('does not run both directions of an annotated migration or offer only invalid choices', () => {
    assert.throws(
        () =>
            source({
                'migrations/001.sql': `-- +goose Up\n${table}\n-- +goose Down\nDROP TABLE users;`,
            }),
        { code: 'SCHEMA_CONFIGURATION_MISSING' }
    );
    assert.throws(
        () =>
            source({ 'atlas.hcl': 'env "a" {src=var.a} env "b" {src=var.b}' }),
        { code: 'SCHEMA_CONFIGURATION_MISSING' }
    );
});

test('does not confuse SQL text literals with schema statements or changes', () => {
    assert.throws(
        () =>
            source({
                'queries/report.sql': "SELECT 'CREATE TABLE fake(id int);';",
            }),
        { code: 'SCHEMA_SOURCE_NOT_FOUND' }
    );
    const result = source({
        'schema/users.sql': table,
        'schema/functions.sql':
            "CREATE FUNCTION sample() RETURNS text AS $$ BEGIN RETURN 'INSERT INTO users VALUES (1)'; END; $$ LANGUAGE plpgsql;",
    });
    assert.equal(result.files.length, 2);
});

test('recognizes unsupported standalone Atlas HCL instead of claiming no input exists', () => {
    assert.throws(
        () =>
            source({
                'database/schema.hcl': 'schema "public" {}\ntable "users" {}',
            }),
        (error) =>
            error.code === 'SCHEMA_CONFIGURATION_MISSING' &&
            error.message.includes('HCL 스키마')
    );
});

test('applies migration direction guards to the legacy standard path too', () => {
    assert.throws(
        () =>
            source({
                'db/migration/001.down.sql': 'DROP TABLE IF EXISTS users;',
            }),
        { code: 'SCHEMA_SOURCE_NOT_FOUND' }
    );
    assert.throws(
        () =>
            source({
                'db/migration/001.sql':
                    '-- +goose Up\nDROP TABLE IF EXISTS users;\n-- +goose Down\nSELECT 1;',
            }),
        { code: 'SCHEMA_CONFIGURATION_MISSING' }
    );
});

test('groups a linked Atlas project, defaults to native versioned replay and preserves explicit declaration', () => {
    const files = {
        'atlas.hcl':
            'env "ci" {src="file://db/schema" migration {dir="file://db/migration"}} env "prod" {migration {dir="file://db/migration"}}',
        'db/schema/users.sql': table,
        'db/migration/001.sql': table,
        'db/migration/atlas.sum': 'h1:fixture',
    };
    const result = source(files);
    expectAtlas(result);
    assert.equal(result.kind, 'sql-migrations');
    assert.equal(result.atlas.mode, 'versioned');
    assert.ok(result.files.includes('db/migration/atlas.sum'));
    const declared = source(files, 'atlas:atlas-schema:db/schema');
    assert.equal(declared.atlas.mode, 'declarative');
    assert.equal(isSchemaInputFile('db/migration/atlas.sum'), true);
    const withoutChecksum = { ...files };
    delete withoutChecksum['db/migration/atlas.sum'];
    assert.ok(
        candidates(withoutChecksum).some((choice) =>
            /atlas.sum/.test(choice.problem ?? '')
        )
    );
    const separate = {
        ...files,
        'atlas.hcl':
            files['atlas.hcl'] + ' env "other" {src="file://other.sql"}',
        'other.sql': table,
    };
    assert.equal(candidates(separate).length, 2);
});
function expectAtlas(result) {
    assert.equal(result.runner, 'atlas');
}

test('explicit input discovery offers both linked Atlas bases even when versioned is the automatic default', () => {
    const files = {
        'atlas.hcl':
            'env "ci" {src="file://db/schema" migration {dir="file://db/migration"}}',
        'db/schema/users.sql': table,
        'db/migration/001.sql': table,
        'db/migration/atlas.sum': 'h1:fixture',
    };
    assert.throws(
        () => source(files, 'choose'),
        (error) =>
            error.code === 'SCHEMA_SELECTION_REQUIRED' &&
            error.candidates.length === 2
    );
});

test('rejects unsupported Atlas migration formats and preserves every SQL file for native checksums', () => {
    for (const format of ['flyway', 'golang-migrate', 'var.format'])
        assert.throws(
            () =>
                source({
                    'atlas.hcl': `env "prod" {migration {dir="file://migrations" format=${format}}}`,
                    'migrations/V1__base.sql': table,
                    'migrations/atlas.sum': 'h1:fixture',
                }),
            { code: 'SCHEMA_RUNNER_UNSUPPORTED' }
        );
    const result = source({
        'atlas.hcl': 'env "prod" {migration {dir="file://migrations"}}',
        'migrations/001.sql': table,
        'migrations/002.down.sql': '-- meaningful native file',
        'migrations/atlas.sum': 'h1:fixture',
    });
    assert.ok(result.files.includes('migrations/002.down.sql'));
});
test('keeps Atlas links across environments referring to the same declaration id', () => {
    const result = source({
        'atlas.hcl':
            'env "ci" {src="file://schema" migration {dir="file://migrations"}} env "local" {src="file://schema"}',
        'schema/users.sql': table,
        'migrations/001.sql': table,
        'migrations/atlas.sum': 'h1:fixture',
    });
    assert.equal(result.atlas.mode, 'versioned');
});
