import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    mkdtempSync,
    mkdirSync,
    copyFileSync,
    writeFileSync,
    readFileSync,
    existsSync,
    rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

test(
    'publishes two repositories with equal branch/table names without replacing legacy IDs',
    { skip: process.platform === 'win32' },
    () => {
        const root = mkdtempSync(
            path.join(tmpdir(), 'chartdb-multi-repo-test-')
        );
        try {
            const tools = path.join(root, 'tools/local-erd');
            const bin = path.join(root, 'bin');
            mkdirSync(tools, { recursive: true });
            mkdirSync(path.join(root, 'src/lib/data/sql-import'), {
                recursive: true,
            });
            copyFileSync(
                new URL(
                    '../../src/lib/data/sql-import/sql-dialect.js',
                    import.meta.url
                ),
                path.join(root, 'src/lib/data/sql-import/sql-dialect.js')
            );
            mkdirSync(bin);
            for (const file of [
                'sync.mjs',
                'database-replay.mjs',
                'metadata-normalize.mjs',
                'metadata-queries.mjs',
                'alembic-replay.mjs',
                'atlas-replay.mjs',
                'airflow-replay.mjs',
                'atomic-publish.mjs',
                'branches.mjs',
                'cli-command.mjs',
                'local-source.mjs',
                'schema-replay.mjs',
                'flyway-config.mjs',
                'database-detection.mjs',
                'sql-database-detection.mjs',
                'diagnostics.mjs',
                'diagnostics-error.mjs',
                'diagnostics-schema.js',
                'keeperd-version.mjs',
                'database-engines.js',
                'sync-errors.mjs',
                'git-credentials.mjs',
                'state-paths.mjs',
                'state-lock.mjs',
                'schema-diff.js',
                'introspect.sql',
            ])
                copyFileSync(
                    fileURLToPath(new URL(file, import.meta.url)),
                    path.join(tools, file)
                );
            mkdirSync(path.join(root, '.local-erd/data'), { recursive: true });
            const primary = 'https://github.com/example/backend.git';
            const other = 'https://github.com/example/other.git';
            writeFileSync(
                path.join(root, '.local-erd/config.json'),
                JSON.stringify({ repositoryUrl: primary })
            );
            const raw = {
                tables: [
                    { oid: 1, name: 'users', schema: 'public', relkind: 'r' },
                    { oid: 2, name: 'roles', schema: 'public', relkind: 'r' },
                ],
                columns: [
                    {
                        oid: 1,
                        num: 1,
                        name: 'id',
                        type: 'bigint',
                        pk: true,
                        unique: true,
                        nullable: false,
                    },
                    {
                        oid: 2,
                        num: 1,
                        name: 'id',
                        type: 'bigint',
                        pk: true,
                        unique: true,
                        nullable: false,
                    },
                ],
                indexes: [],
                checks: [],
                foreignKeys: [],
            };
            const baseRaw = {
                ...raw,
                tables: raw.tables.slice(0, 1),
                columns: [{ ...raw.columns[0], type: 'integer' }],
            };
            const gitStub = `#!${process.execPath}\nconst fs=require('node:fs'),path=require('node:path'),a=process.argv.slice(2),input=JSON.parse(process.env.SYNC_TEST_BASE_INPUT&&a.some(v=>v==='def456'||v.startsWith('def456:'))?process.env.SYNC_TEST_BASE_INPUT:process.env.SYNC_TEST_INPUT||'null'); if(a[0]==='clone')fs.mkdirSync(path.join(a.at(-1),'.git'),{recursive:true});else if(a.includes('get-url'))console.log(process.env.SYNC_TEST_REPOSITORY);else if(a.includes('merge-base'))console.log('def456');else if(a.includes('rev-list'))console.log('1');else if(a.includes('rev-parse'))console.log(a.join(' ').includes('develop')?'develop123':'abc123');else if(a.includes('ls-tree')&&input)process.stdout.write(Object.keys(input).map(n=>'100644 blob abc123\\t'+n+'\\0').join(''));else if(a.includes('show')&&input)console.log(input[a.at(-1).slice(a.at(-1).indexOf(':')+1)]);else if(a.includes('ls-tree'))console.log(process.env.SYNC_TEST_FAIL?'':'100644 blob abc123\\tdb/schema/users.sql\\0'+'100644 blob def456\\tdb/migration/001.sql\\0');else if(a.includes('show'))console.log(a.at(-1).includes('db/schema/')?'CREATE TABLE users(id bigint); CREATE TABLE roles(id bigint);':'FAIL_IF_MIGRATION_IS_REPLAYED');`;
            const dockerStub = `#!${process.execPath}\nconst fs=require('node:fs'),a=process.argv.slice(2);fs.appendFileSync(process.env.SYNC_TEST_DOCKER_LOG,JSON.stringify(a)+'\\n');if(a.includes('-qAt'))console.log(a[a.indexOf('-d')+1].endsWith('_base')?${JSON.stringify(JSON.stringify(baseRaw))}:${JSON.stringify(JSON.stringify(raw))});else if(a.includes('psql')&&fs.readFileSync(0,'utf8').includes('FAIL_IF_MIGRATION_IS_REPLAYED'))process.exit(1);`;
            writeFileSync(path.join(bin, 'git'), gitStub, { mode: 0o755 });
            writeFileSync(path.join(bin, 'docker'), dockerStub, {
                mode: 0o755,
            });
            const run = (
                url,
                fail = false,
                input = null,
                selection,
                database = 'postgresql',
                baseInput
            ) =>
                spawnSync(
                    process.execPath,
                    [
                        path.join(tools, 'sync.mjs'),
                        '--offline',
                        '--branch=main',
                        `--repository=${url}`,
                        ...(database ? [`--database=${database}`] : []),
                        ...(selection ? [`--schema-source=${selection}`] : []),
                    ],
                    {
                        cwd: root,
                        encoding: 'utf8',
                        env: {
                            ...process.env,
                            PATH: `${bin}:${process.env.PATH}`,
                            SYNC_TEST_DOCKER_LOG: path.join(root, 'docker.log'),
                            SYNC_TEST_REPOSITORY: url,
                            SYNC_TEST_INPUT: JSON.stringify(input),
                            SYNC_TEST_BASE_INPUT: baseInput
                                ? JSON.stringify(baseInput)
                                : '',
                            SYNC_TEST_FAIL: fail ? '1' : '',
                            KEEPERD_STATE_DIR: path.join(root, '.local-erd'),
                        },
                    }
                );
            const file = path.join(root, '.local-erd/data/snapshots.json');
            const first = run(primary);
            assert.equal(first.status, 0, first.stderr);
            const original = JSON.parse(readFileSync(file, 'utf8'))
                .snapshots[0];
            assert.equal(original.diagram.id, 'debut-main');
            assert.deepEqual(original.schemaSource, {
                kind: 'atlas-schema',
                databaseType: 'postgresql',
                databaseDetection: {
                    status: 'unknown',
                    engines: [],
                    evidence: [],
                },
                label: 'Atlas 선언 스키마',
                path: 'db/schema/*.sql',
                files: 1,
            });
            assert.equal(original.migrations, 0);
            assert.deepEqual(original.schemaAdditions, {
                newTableIds: [original.diagram.tables[1].id],
                newFieldIds: [],
                changedTableIds: [original.diagram.tables[0].id],
                changedFieldIds: [original.diagram.tables[0].fields[0].id],
                removedTables: 0,
                removedFields: 0,
                allTablesNew: false,
                comparison: {
                    kind: 'branch-base',
                    branch: 'develop',
                    revision: 'def456',
                },
            });
            // Simulate pre-multi-repository snapshots lacking repository metadata.
            const legacy = structuredClone(original);
            delete legacy.repositoryUrl;
            writeFileSync(file, JSON.stringify({ snapshots: [legacy] }));
            const second = run(other);
            assert.equal(second.status, 0, second.stderr);
            const snapshots = JSON.parse(readFileSync(file, 'utf8')).snapshots;
            assert.equal(snapshots.length, 2);
            assert.deepEqual(snapshots[0], original);
            assert.notEqual(snapshots[1].diagram.id, original.diagram.id);
            assert.notEqual(
                snapshots[1].diagram.tables[0].id,
                original.diagram.tables[0].id
            );
            assert.notEqual(
                snapshots[1].diagram.areas[0].id,
                original.diagram.areas[0].id
            );
            assert.ok(
                existsSync(
                    path.join(
                        root,
                        '.local-erd/data',
                        `${snapshots[1].diagram.id.replace(/^debut-/, '')}.chartdb.json`
                    )
                )
            );
            assert.equal(run(other).status, 0);
            const unchanged = JSON.parse(readFileSync(file, 'utf8')).snapshots;
            assert.equal(unchanged.length, 2);
            assert.deepEqual(unchanged[1].schemaAdditions, {
                newTableIds: [unchanged[1].diagram.tables[1].id],
                newFieldIds: [],
                changedTableIds: [unchanged[1].diagram.tables[0].id],
                changedFieldIds: [unchanged[1].diagram.tables[0].fields[0].id],
                removedTables: 0,
                removedFields: 0,
                allTablesNew: false,
                comparison: {
                    kind: 'branch-base',
                    branch: 'develop',
                    revision: 'def456',
                },
            });
            const nested = run(other, false, {
                'backend/atlas.hcl': 'env "local" { src = "file://schema" }',
                'backend/schema/users.sql': 'CREATE TABLE users(id bigint);',
            });
            assert.equal(nested.status, 0, nested.stderr);
            assert.equal(
                JSON.parse(readFileSync(file, 'utf8')).snapshots[1].schemaSource
                    .path,
                'file://schema'
            );
            const multi = {
                'api/schema/users.sql': 'CREATE TABLE users(id bigint);',
                'admin/schema/users.sql':
                    'CREATE TABLE admin_users(id bigint);',
            };
            const beforeChoice = readFileSync(file, 'utf8');
            const beforeDocker = readFileSync(
                path.join(root, 'docker.log'),
                'utf8'
            );
            const choice = run(other, false, multi);
            assert.equal(
                readFileSync(path.join(root, 'docker.log'), 'utf8'),
                beforeDocker
            );
            assert.equal(choice.status, 1);
            const detail = JSON.parse(choice.stderr.trim().split('\n').at(-1));
            assert.equal(detail.code, 'SCHEMA_SELECTION_REQUIRED');
            assert.equal(detail.candidates.length, 2);
            assert.equal(readFileSync(file, 'utf8'), beforeChoice);
            const selected = detail.candidates.find((candidate) =>
                candidate.path.startsWith('api/')
            ).id;
            const chosen = run(other, false, multi, selected);
            assert.equal(chosen.status, 0, chosen.stderr);
            const chosenSnapshot = JSON.parse(readFileSync(file, 'utf8'))
                .snapshots[1];
            assert.equal(chosenSnapshot.schemaSelection, selected);
            assert.equal(chosenSnapshot.schemaSource.path, 'api/schema/*.sql');
            assert.equal(
                chosenSnapshot.schemaAdditions.comparison.kind,
                'branch-base'
            );
            assert.equal(run(other, false, multi, 'not-a-candidate').status, 1);
            const beforeDatabaseChoice = readFileSync(file, 'utf8');
            const beforeDatabaseDocker = readFileSync(
                path.join(root, 'docker.log'),
                'utf8'
            );
            const unknownInput = {
                'db/schema/users.sql': 'CREATE TABLE users(id bigint);',
            };
            const missingDatabase = run(
                other,
                false,
                unknownInput,
                undefined,
                null
            );
            assert.equal(missingDatabase.status, 1);
            const databaseDetail = JSON.parse(
                missingDatabase.stderr.trim().split('\n').at(-1)
            );
            assert.equal(databaseDetail.code, 'DATABASE_SELECTION_REQUIRED');
            assert.equal(databaseDetail.databaseDetection.status, 'unknown');
            assert.equal(readFileSync(file, 'utf8'), beforeDatabaseChoice);
            assert.equal(
                readFileSync(path.join(root, 'docker.log'), 'utf8'),
                beforeDatabaseDocker
            );
            const autoDetected = run(
                other,
                false,
                {
                    ...unknownInput,
                    'drizzle.config.ts':
                        'export default {dialect:"postgresql"};',
                },
                undefined,
                null,
                unknownInput
            );
            assert.equal(autoDetected.status, 0, autoDetected.stderr);
            const autoSnapshot = JSON.parse(readFileSync(file, 'utf8'))
                .snapshots[1];
            assert.equal(autoSnapshot.schemaSource.databaseType, 'postgresql');
            assert.equal(
                autoSnapshot.schemaSource.databaseDetection.status,
                'detected'
            );
            assert.equal(autoSnapshot.databaseSelection, undefined);
            const beforeMismatch = readFileSync(file, 'utf8');
            const beforeMismatchDocker = readFileSync(
                path.join(root, 'docker.log'),
                'utf8'
            );
            const mismatch = run(
                other,
                false,
                {
                    ...unknownInput,
                    'drizzle.config.ts':
                        'export default {dialect:"postgresql"};',
                },
                undefined,
                'mysql'
            );
            assert.equal(mismatch.status, 1);
            const mismatchDetail = JSON.parse(
                mismatch.stderr.trim().split('\n').at(-1)
            );
            assert.equal(mismatchDetail.code, 'DATABASE_TYPE_MISMATCH');
            assert.match(mismatchDetail.error, /MySQL.*PostgreSQL/);
            assert.deepEqual(mismatchDetail.databaseDetection.engines, [
                'postgresql',
            ]);
            assert.equal(readFileSync(file, 'utf8'), beforeMismatch);
            assert.equal(
                readFileSync(path.join(root, 'docker.log'), 'utf8'),
                beforeMismatchDocker
            );
            assert.equal(
                autoSnapshot.schemaAdditions.comparison.kind,
                'branch-base'
            );
            const changedBaseEngine = run(
                other,
                false,
                {
                    ...unknownInput,
                    'drizzle.config.ts':
                        'export default {dialect:"postgresql"};',
                },
                undefined,
                null,
                {
                    ...unknownInput,
                    'drizzle.config.ts': 'export default {dialect:"sqlite"};',
                }
            );
            assert.equal(changedBaseEngine.status, 0, changedBaseEngine.stderr);
            assert.equal(
                JSON.parse(readFileSync(file, 'utf8')).snapshots[1]
                    .schemaAdditions.comparison.kind,
                'unavailable'
            );
            const beforeFailure = readFileSync(file, 'utf8');
            assert.equal(run(other, true).status, 1);
            assert.equal(readFileSync(file, 'utf8'), beforeFailure);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    }
);
