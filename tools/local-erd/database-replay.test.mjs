import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
    createDatabaseRuntime,
    resolveDatabaseType,
} from './database-replay.mjs';
import { selectSchemaSource } from './schema-replay.mjs';
import { databaseEngines } from './database-engines.js';

test('detects all supported Atlas database engines without connecting to configured URLs', () => {
    for (const [url, databaseType] of Object.entries({
        'docker://postgres/17/dev': 'postgresql',
        'docker://mysql/8/dev': 'mysql',
        'docker://maria/11/dev': 'mariadb',
        'sqlite://file?mode=memory': 'sqlite',
        'sqlserver://user:password@production/db': 'sql_server',
        'crdb://production/db': 'cockroachdb',
        'oracle://production/db': 'oracle',
        'clickhouse://production/db': 'clickhouse',
    })) {
        const source = selectSchemaSource(
            new Map([
                [
                    'atlas.hcl',
                    `env "dev" {src="file://schema.sql" dev="${url}"}`,
                ],
                ['schema.sql', 'CREATE TABLE users(id int);'],
            ])
        );
        assert.equal(source.databaseType, databaseType);
        if (['postgresql', 'mysql', 'mariadb'].includes(databaseType)) {
            assert.equal(resolveDatabaseType(source), databaseType);
            assert.equal(
                resolveDatabaseType(source, databaseType),
                databaseType
            );
        } else {
            assert.throws(() => resolveDatabaseType(source), {
                code: 'SCHEMA_RUNNER_UNSUPPORTED',
            });
        }
        assert.throws(() => resolveDatabaseType(source, 'unknown'), {
            code: 'DATABASE_TYPE_INVALID',
        });
        const other = databaseType === 'mysql' ? 'sqlite' : 'mysql';
        assert.throws(() => resolveDatabaseType(source, other), {
            code: 'DATABASE_TYPE_MISMATCH',
        });
    }
    assert.throws(() => resolveDatabaseType({ kind: 'alembic' }, 'mysql'), {
        code: 'DATABASE_TYPE_MISMATCH',
    });
    assert.equal(
        resolveDatabaseType({ kind: 'atlas-schema' }, 'sqlite'),
        'sqlite'
    );
});

test('rejects a manual engine that contradicts a single detected database before allocating a runtime', () => {
    const source = {
        id: 'sql:schema',
        kind: 'atlas-schema',
        path: 'db/schema.sql',
        databaseDetection: {
            status: 'detected',
            engines: ['postgresql'],
            evidence: [{ path: 'drizzle.config.ts', engines: ['postgresql'] }],
        },
    };
    assert.equal(resolveDatabaseType(source), 'postgresql');
    assert.equal(resolveDatabaseType(source, 'postgresql'), 'postgresql');
    assert.throws(
        () => resolveDatabaseType(source, 'mysql'),
        (error) => {
            assert.equal(error.code, 'DATABASE_TYPE_MISMATCH');
            assert.match(error.message, /MySQL/);
            assert.match(error.message, /PostgreSQL/);
            assert.deepEqual(error.databaseDetection, source.databaseDetection);
            assert.equal(error.schemaSelection, source.id);
            return true;
        }
    );
});

test('never accepts SQL Server terms implicitly or starts an unsupported platform', async () => {
    const commands = [];
    const runtime = (environment) =>
        createDatabaseRuntime({
            databaseType: 'sql_server',
            container: 'test',
            environment,
            run: (...args) => {
                commands.push(args);
                return 'aarch64';
            },
        });
    await assert.rejects(runtime({}).start(), {
        code: 'DATABASE_LICENSE_REQUIRED',
    });
    assert.equal(commands.length, 0);
    await assert.rejects(
        runtime({ KEEPERD_ACCEPT_SQLSERVER_EULA: 'Y' }).start(),
        { code: 'DATABASE_PLATFORM_UNSUPPORTED' }
    );
    assert.equal(commands.length, 1);
    assert.deepEqual(commands[0], [
        'docker',
        ['info', '--format', '{{.Architecture}}'],
        undefined,
    ]);
});

test('rejects an unsafe Oracle subnet before allocating resources', async () => {
    const commands = [];
    const runtime = createDatabaseRuntime({
        databaseType: 'oracle',
        container: 'test',
        environment: { KEEPERD_ORACLE_SUBNET: '8.8.8.0/24' },
        run: (...args) => commands.push(args),
    });
    await assert.rejects(runtime.start(), { code: 'DATABASE_NETWORK_INVALID' });
    runtime.stop();
    assert.equal(commands.length, 0);
});

for (const databaseType of Object.keys(databaseEngines).sort(
    (a, b) => Number(a === 'oracle') - Number(b === 'oracle')
)) {
    test(
        `real ${databaseType} replays SQL and extracts schema, keys, defaults and ALTER changes`,
        {
            skip: !process.env.KEEPERD_DATABASE_TEST?.split(',').includes(
                databaseType
            ),
            timeout: 600000,
        },
        async (context) => {
            const run = (command, args, input) =>
                execFileSync(command, args, {
                    input,
                    encoding: 'utf8',
                    timeout: 300000,
                    maxBuffer: 32 * 1024 * 1024,
                    stdio: ['pipe', 'pipe', 'pipe'],
                });
            const container = `keeperd-engine-test-${process.pid}-${databaseType.replaceAll('_', '-')}`;
            const runtime = createDatabaseRuntime({
                databaseType,
                container,
                run,
            });
            const database =
                databaseType === 'oracle' ? 'KEEPERD_TEST' : 'keeperd_test';
            try {
                await runtime.start();
                runtime.createDatabase(database);
                const sql =
                    databaseType === 'clickhouse'
                        ? 'CREATE TABLE parents (tenant_id Int32, id Int32) ENGINE=MergeTree ORDER BY (tenant_id,id);'
                        : `CREATE TABLE parents (tenant_id int NOT NULL, id int NOT NULL, PRIMARY KEY (tenant_id,id));
                 CREATE TABLE children (id int PRIMARY KEY, tenant_id int, parent_id int,
                     CONSTRAINT parent_fk FOREIGN KEY (tenant_id,parent_id) REFERENCES parents(tenant_id,id));
                 CREATE INDEX children_parent_idx ON children(tenant_id,parent_id);`;
                runtime.execute(database, sql);
                const columnKeyword = ['oracle', 'sql_server'].includes(
                    databaseType
                )
                    ? ''
                    : 'COLUMN ';
                runtime.execute(
                    database,
                    `ALTER TABLE parents ADD ${columnKeyword}label ${databaseType === 'clickhouse' ? 'String' : 'varchar(80)'} DEFAULT 'hello "world"';`
                );
                const comment = '상태 ("Y"/"N") \\ path\nnext\tline\rreturn';
                if (
                    ['mysql', 'mariadb', 'cockroachdb'].includes(databaseType)
                ) {
                    const escaped = comment.replaceAll("'", "''");
                    if (databaseType === 'cockroachdb')
                        runtime.execute(
                            database,
                            `COMMENT ON TABLE parents IS '${escaped}'; COMMENT ON COLUMN parents.label IS '${escaped}';`
                        );
                    else {
                        const literal = escaped
                            .replaceAll('\\', '\\\\')
                            .replaceAll('\n', '\\n')
                            .replaceAll('\t', '\\t')
                            .replaceAll('\r', '\\r');
                        runtime.execute(
                            database,
                            `ALTER TABLE parents COMMENT='${literal}'; ALTER TABLE parents MODIFY label varchar(80) DEFAULT 'hello "world"' COMMENT '${literal}';`
                        );
                    }
                }
                if (databaseType === 'oracle')
                    runtime.execute(
                        database,
                        `CREATE VIEW parents_view AS SELECT tenant_id, id FROM parents;
                        CREATE SYNONYM parents_alias FOR parents;
                        CREATE MATERIALIZED VIEW parents_materialized AS SELECT tenant_id, id FROM parents;
                        CREATE INDEX parents_desc_idx ON parents(id DESC);
                        CREATE INDEX parents_upper_idx ON parents(UPPER(label));
                        CREATE TABLE identities (id NUMBER GENERATED ALWAYS AS IDENTITY, name VARCHAR2(80));`
                    );
                if (databaseType === 'mysql')
                    runtime.execute(
                        database,
                        `CREATE TABLE expression_keys (tenant_id int NOT NULL, email varchar(80));
                        CREATE UNIQUE INDEX expr_unique ON expression_keys (tenant_id, (LOWER(email)));`
                    );
                const raw = runtime.introspect(database);
                const parents = raw.tables.find(
                    (t) => t.name.toLowerCase() === 'parents'
                );
                assert.ok(parents, JSON.stringify(raw));
                const fields = raw.columns.filter((c) => c.oid === parents.oid);
                assert.deepEqual(
                    fields.map((c) => c.name.toLowerCase()),
                    ['tenant_id', 'id', 'label']
                );
                assert.ok(fields[0].pk);
                assert.ok(fields[1].pk);
                assert.ok(
                    !fields[0].unique,
                    'A component of a composite key is not individually unique'
                );
                assert.match(fields[2].default, /hello "world"/);
                if (databaseType === 'mysql') {
                    const expression = raw.tables.find(
                        (t) => t.name === 'expression_keys'
                    );
                    assert.ok(expression);
                    assert.equal(
                        raw.indexes.some(
                            (i) =>
                                i.oid === expression.oid &&
                                i.name === 'expr_unique'
                        ),
                        false
                    );
                    assert.equal(
                        raw.columns.find(
                            (c) =>
                                c.oid === expression.oid &&
                                c.name === 'tenant_id'
                        ).unique,
                        false
                    );
                }
                if (databaseType === 'sql_server')
                    assert.equal(
                        fields[2].default.includes('\\"'),
                        false,
                        'JSON escaping must not add backslashes to SQL defaults'
                    );
                if (
                    ['mysql', 'mariadb', 'cockroachdb'].includes(databaseType)
                ) {
                    assert.equal(parents.comments, comment);
                    assert.equal(fields[2].comments, comment);
                }
                if (databaseType === 'oracle') {
                    assert.equal(
                        raw.tables.find((t) => t.name === 'PARENTS_VIEW')
                            .relkind,
                        'v'
                    );
                    assert.ok(
                        raw.tables.some(
                            (t) => t.name === 'PARENTS_MATERIALIZED'
                        )
                    );
                    assert.equal(
                        raw.indexes.some((i) =>
                            ['PARENTS_DESC_IDX', 'PARENTS_UPPER_IDX'].includes(
                                i.name
                            )
                        ),
                        false
                    );
                    const identities = raw.tables.find(
                        (t) => t.name === 'IDENTITIES'
                    );
                    const identity = raw.columns.find(
                        (c) => c.oid === identities.oid && c.name === 'ID'
                    );
                    assert.equal(identity.increment, true);
                    assert.equal(identity.default, null);
                    const base = `${database}_BASE`;
                    runtime.createDatabase(base);
                    runtime.execute(
                        base,
                        'CREATE TABLE identities (id NUMBER GENERATED ALWAYS AS IDENTITY, name VARCHAR2(80));'
                    );
                    const baseRaw = runtime.introspect(base);
                    const baseIdentity = baseRaw.columns.find(
                        (c) => c.name === 'ID'
                    );
                    assert.equal(baseIdentity.default, identity.default);
                    assert.equal(baseIdentity.increment, identity.increment);
                }
                if (databaseType !== 'clickhouse') {
                    assert.equal(
                        raw.indexes.filter((i) => i.oid === parents.oid && i.pk)
                            .length,
                        1,
                        'Only the catalog PK index is primary'
                    );
                    const children = raw.tables.find(
                        (t) => t.name.toLowerCase() === 'children'
                    );
                    const fk = raw.foreignKeys.find(
                        (f) => f.source === children.oid
                    );
                    assert.ok(fk);
                    assert.equal(fk.target, parents.oid);
                    assert.deepEqual(
                        fk.sources.map((n) =>
                            raw.columns
                                .find(
                                    (c) => c.oid === children.oid && c.num === n
                                )
                                .name.toLowerCase()
                        ),
                        ['tenant_id', 'parent_id']
                    );
                    assert.deepEqual(
                        fk.targets.map((n) =>
                            raw.columns
                                .find(
                                    (c) => c.oid === parents.oid && c.num === n
                                )
                                .name.toLowerCase()
                        ),
                        ['tenant_id', 'id']
                    );
                    assert.equal(
                        raw.indexes.find(
                            (i) =>
                                i.name.toLowerCase() === 'children_parent_idx'
                        ).fields.length,
                        2
                    );
                }
                assert.throws(() =>
                    runtime.execute(database, 'THIS IS INVALID SQL;')
                );
            } catch (error) {
                if (error.stdout) context.diagnostic(String(error.stdout));
                if (databaseType === 'clickhouse') {
                    const logs = spawnSync(
                        'docker',
                        [
                            'exec',
                            container,
                            'tail',
                            '-n',
                            '25',
                            '/var/log/clickhouse-server/clickhouse-server.err.log',
                        ],
                        { encoding: 'utf8', timeout: 10000 }
                    );
                    context.diagnostic(
                        `${logs.stdout ?? ''}${logs.stderr ?? ''}`
                    );
                }
                context.diagnostic(
                    String(error.cause?.stderr ?? error.stderr ?? error.message)
                );
                try {
                    context.diagnostic(
                        run('docker', ['logs', '--tail', '35', container])
                    );
                } catch {
                    /* Container may already be gone. */
                }
                throw error;
            } finally {
                runtime.stop();
            }
            const names = run('docker', [
                'ps',
                '-a',
                '--filter',
                `name=^/${container}$`,
                '--format',
                '{{.Names}}',
            ]);
            assert.equal(names.trim(), '');
            if (databaseType === 'oracle')
                assert.throws(() =>
                    run('docker', [
                        'network',
                        'inspect',
                        `${container}-network`,
                    ])
                );
        }
    );
}
