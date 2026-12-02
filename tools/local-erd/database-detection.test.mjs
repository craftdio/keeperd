import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectSchemaSource, isSchemaInputFile } from './schema-replay.mjs';
import { resolveDatabaseType } from './database-replay.mjs';

const sql = 'CREATE TABLE users(id bigint PRIMARY KEY);';
const source = (configs, name = 'db/schema/users.sql') =>
    selectSchemaSource(new Map([[name, sql], ...Object.entries(configs)]));

test('reads explicit Prisma datasource providers for every compatible engine', () => {
    for (const [provider, engine] of Object.entries({
        postgresql: 'postgresql',
        sqlite: 'sqlite',
        sqlserver: 'sql_server',
        cockroachdb: 'cockroachdb',
    })) {
        const schema = source({
            'prisma/schema.prisma': `datasource db { provider = "${provider}" url = env("DATABASE_URL") }`,
        });
        assert.equal(resolveDatabaseType(schema), engine);
        assert.equal(schema.databaseDetection.status, 'detected');
    }
});

test('reads static exported Drizzle and Knex declarations without executing code', () => {
    for (const [name, contents, expected] of [
        [
            'drizzle.config.ts',
            'export default defineConfig({ dialect: "postgresql", dbCredentials: {url: process.env.DATABASE_URL} });',
            'postgresql',
        ],
        [
            'drizzle.config.mjs',
            'export default { "dialect": "sqlite" };',
            'sqlite',
        ],
        [
            'knexfile.cjs',
            'module.exports = { development: {client: "pg"}, production: {client: "pg"} };',
            'postgresql',
        ],
        ['knexfile.ts', 'export default {client: "oracledb"};', 'oracle'],
        [
            'knexfile.js',
            'module.exports = {client: "better-sqlite3"};',
            'sqlite',
        ],
    ]) {
        assert.equal(
            resolveDatabaseType(source({ [name]: contents })),
            expected
        );
    }
});

test('does not confuse a MySQL connector with a known MySQL or MariaDB server', () => {
    for (const config of [
        { 'prisma/schema.prisma': 'datasource db {provider="mysql"}' },
        { 'drizzle.config.ts': 'export default {dialect:"mysql"};' },
        { 'knexfile.js': 'module.exports={client:"mysql2"};' },
    ]) {
        const schema = source(config);
        assert.throws(() => resolveDatabaseType(schema), {
            code: 'DATABASE_SELECTION_REQUIRED',
        });
        assert.deepEqual(schema.databaseDetection.engines, [
            'mariadb',
            'mysql',
        ]);
        assert.equal(resolveDatabaseType(schema, 'mariadb'), 'mariadb');
        for (const engine of ['mysql', 'mariadb']) {
            assert.equal(
                resolveDatabaseType(
                    source({
                        ...config,
                        'compose.yml': `services:\n  db:\n    image: ${engine}:latest\n`,
                    })
                ),
                engine
            );
        }
    }
});

test('recognizes supported static Compose image names and ignores non-database services', () => {
    for (const [image, engine] of Object.entries({
        'postgres:17-alpine': 'postgresql',
        'mysql:8.4': 'mysql',
        'mariadb:11': 'mariadb',
        'cockroachdb/cockroach:v25.2': 'cockroachdb',
        'mcr.microsoft.com/mssql/server:2022-latest': 'sql_server',
        'gvenzl/oracle-free:23-slim': 'oracle',
        'clickhouse/clickhouse-server:25': 'clickhouse',
    })) {
        const schema = source({
            'compose.yaml': `services:\n  cache:\n    image: redis:7\n  db:\n    image: "${image}" # database\n`,
        });
        assert.equal(resolveDatabaseType(schema), engine);
    }
});

test('Compose override images cannot falsely narrow a MySQL/MariaDB connector', () => {
    for (const name of [
        'compose.override.yml',
        'compose.override.yaml',
        'docker-compose.override.yml',
        'docker-compose.override.yaml',
    ]) {
        const configs = {
            'drizzle.config.ts': 'export default {dialect:"mysql"};',
            'compose.yml': 'services:\n  db:\n    image: mysql:8.4\n',
            [name]: 'services:\n  db:\n    image: mariadb:11\n',
        };
        assert.equal(isSchemaInputFile(name), true);
        const detected = source(configs);
        assert.equal(detected.databaseDetection.status, 'ambiguous');
        assert.deepEqual(detected.databaseDetection.engines, [
            'mariadb',
            'mysql',
        ]);
        assert.equal(resolveDatabaseType(detected, 'mariadb'), 'mariadb');
        configs[name] =
            'services:\n  db:\n    environment:\n      LOCAL: true\n';
        assert.equal(resolveDatabaseType(source(configs)), 'mysql');
    }
});

test('uses the selected service configuration and never borrows a sibling service engine', () => {
    const configs = {
        'compose.yml': 'services:\n  db:\n    image: postgres:17\n',
        'api/drizzle.config.ts': 'export default {dialect: "mysql"};',
        'api/compose.yml': 'services:\n  db:\n    image: mysql:8.4\n',
        'admin/drizzle.config.ts': 'export default {dialect: "sqlite"};',
    };
    assert.equal(
        resolveDatabaseType(source(configs, 'api/db/schema/users.sql')),
        'mysql'
    );
    assert.equal(
        resolveDatabaseType(source(configs, 'admin/db/schema/users.sql')),
        'sqlite'
    );
    assert.throws(
        () =>
            resolveDatabaseType(
                source(
                    {
                        'admin/drizzle.config.ts':
                            configs['admin/drizzle.config.ts'],
                    },
                    'api/db/schema/users.sql'
                )
            ),
        { code: 'DATABASE_SELECTION_REQUIRED' }
    );
});

test('requests a choice for common SQL, conflicting configurations and unsupported providers', () => {
    for (const configs of [
        {},
        {
            'knexfile.js':
                'module.exports = {dev:{client:"pg"},test:{client:"sqlite3"}};',
        },
        { 'prisma/schema.prisma': 'datasource db {provider = "mongodb"}' },
        {
            'compose.yml':
                'services:\n  web:\n    command: |\n      image: postgres:17\n    image: example/app:1\n',
        },
        {
            'compose.yml':
                'services:\n  primary:\n    image: postgres:17\n  other:\n    image: ${OTHER_DB_IMAGE}\n',
        },
        {
            'drizzle.config.ts': 'export default {dialect:"mysql"};',
            'compose.yml': 'services:\n  db:\n    image: postgres:17\n',
        },
    ]) {
        const schema = source(configs);
        assert.throws(() => resolveDatabaseType(schema), {
            code: 'DATABASE_SELECTION_REQUIRED',
        });
        assert.equal(resolveDatabaseType(schema, 'mariadb'), 'mariadb');
    }
    assert.equal(
        source({
            'knexfile.js':
                'module.exports = {dev:{client:"pg"},test:{client:"sqlite3"}};',
        }).databaseDetection.status,
        'ambiguous'
    );
});

test('dynamic expressions, comments, strings and overrides cannot become a guessed engine', () => {
    for (const text of [
        'export default {dialect: process.env.DIALECT};',
        'export default {dialect: "mysql" + suffix};',
        'export default config;',
        'export default {...config, dialect: "mysql"};',
        'export default {dialect: "mysql", ...config};',
        'export default {[key]: "sqlite", dialect:"mysql"};',
        '/* dialect: "mysql" */ export default {description: \'dialect: "mysql"\'};',
        'export default {dialect: `mysql`};',
        'export default {dialect: "mysql", dialect: process.env.DIALECT};',
        'export default {pattern: /dialect: "mysql",/};',
        'export default {dbCredentials:{dialect:"mysql"}};',
        'export default {dialect:"mysql"}; module.exports.dialect = process.env.DIALECT;',
    ]) {
        assert.throws(
            () => resolveDatabaseType(source({ 'drizzle.config.ts': text })),
            { code: 'DATABASE_SELECTION_REQUIRED' }
        );
    }
});

test('protects Atlas, configured runners and a single detected engine from conflicting overrides', () => {
    const schema = source({
        'atlas.hcl':
            'env "dev" {src="file://db/schema" dev="docker://mysql/8/dev"}',
        'drizzle.config.ts': 'export default {dialect:"sqlite"};',
    });
    assert.equal(resolveDatabaseType(schema), 'mysql');
    assert.equal(resolveDatabaseType({ kind: 'alembic' }), 'postgresql');
    assert.throws(() => resolveDatabaseType(schema, 'postgresql'), {
        code: 'DATABASE_TYPE_MISMATCH',
    });
    assert.throws(() => resolveDatabaseType({ kind: 'alembic' }, 'mysql'), {
        code: 'DATABASE_TYPE_MISMATCH',
    });
    assert.throws(
        () =>
            resolveDatabaseType(
                source({
                    'drizzle.config.ts':
                        'export default {dialect:"postgresql"};',
                }),
                'mysql'
            ),
        { code: 'DATABASE_TYPE_MISMATCH' }
    );
});

test('an ancestor sidecar cannot silently override disjoint schema SQL evidence', () => {
    const schema = selectSchemaSource(
        new Map([
            [
                'docker-compose.yml',
                'services:\n  keycloak-db:\n    image: postgres:16\n',
            ],
            [
                'services/shop/db/schema/users.sql',
                'CREATE TABLE `users` (`id` int AUTO_INCREMENT PRIMARY KEY) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;',
            ],
        ])
    );
    assert.equal(schema.databaseDetection.status, 'ambiguous');
    assert.deepEqual(schema.databaseDetection.engines, [
        'mariadb',
        'mysql',
        'postgresql',
    ]);
    assert.deepEqual(
        schema.databaseDetection.evidence.map(({ path }) => path),
        ['docker-compose.yml', 'services/shop/db/schema/users.sql']
    );
    assert.throws(() => resolveDatabaseType(schema), {
        code: 'DATABASE_SELECTION_REQUIRED',
    });
    assert.equal(resolveDatabaseType(schema, 'mysql'), 'mysql');
});

test('retains only safe detection evidence and keeps configuration out of executable SQL', () => {
    const schema = source({
        'drizzle.config.ts':
            'export default {dialect:"mysql", dbCredentials:{url:"mysql://alice:secret@private/db"}};',
        'compose.yml': 'services:\n  db:\n    image: mysql:8.4\n',
        'tests/drizzle.config.ts': 'export default {dialect:"sqlite"};',
        'node_modules/foo/drizzle.config.ts':
            'export default {dialect:"sqlite"};',
    });
    assert.deepEqual(schema.files, ['db/schema/users.sql']);
    assert.equal(resolveDatabaseType(schema), 'mysql');
    assert.doesNotMatch(JSON.stringify(schema), /alice|secret|private/);
    for (const file of [
        'prisma/schema.prisma',
        'app/drizzle.config.ts',
        'app/knexfile.cjs',
        'app/compose.yaml',
    ])
        assert.equal(isSchemaInputFile(file), true);
    for (const file of ['.env', '.env.local', 'node_modules/foo/knexfile.js'])
        assert.equal(isSchemaInputFile(file), false);
});
