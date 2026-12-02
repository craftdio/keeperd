import { SyncEnvironmentError } from './sync-errors.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
    mkdtempSync,
    writeFileSync,
    readFileSync,
    statSync,
    rmSync,
} from 'node:fs';
import {
    atlasImage,
    atlasDockerArguments,
    replayAtlas,
} from './atlas-replay.mjs';
import { createDatabaseRuntime } from './database-replay.mjs';
const source = {
    runner: 'atlas',
    files: ['migrations/001.sql', 'migrations/atlas.sum'],
    atlas: { mode: 'versioned', targets: ['migrations'] },
};

test('official Atlas preserves input bytes, pins isolated runtime and stops on checksum failure', () => {
    const workspace = mkdtempSync('/tmp/keeperd-atlas-test-');
    try {
        const files = new Map([
            [
                'migrations/001.sql',
                '-- atlas:txmode none\nCREATE TABLE example(id int);',
            ],
            ['migrations/atlas.sum', 'h1:original'],
        ]);
        const commands = [];
        replayAtlas({
            source,
            files,
            workspace,
            database: 'fixture',
            runtime: {
                container: 'owned',
                connectionUrl: () =>
                    'postgres://postgres@localhost:5432/fixture',
            },
            run: (_cmd, args) => {
                commands.push(args);
                return '';
            },
        });
        assert.equal(
            readFileSync(workspace + '/migrations/001.sql', 'utf8'),
            files.get('migrations/001.sql')
        );
        assert.equal(
            readFileSync(workspace + '/migrations/atlas.sum', 'utf8'),
            'h1:original'
        );
        assert.ok(commands[0].includes('validate'));
        assert.ok(commands[1].includes('apply'));
        for (const args of commands) {
            assert.ok(args.includes('container:owned'));
            assert.ok(args.includes('--read-only'));
            assert.ok(args.includes(atlasImage));
            assert.ok(args.includes('file:///workspace/.keeperd-runner.hcl'));
            assert.ok(!args.includes('--env'));
        }
        const failed = [];
        assert.throws(
            () =>
                replayAtlas({
                    source,
                    files,
                    workspace,
                    database: 'fixture',
                    runtime: {
                        container: 'owned',
                        connectionUrl: () => 'local',
                    },
                    run: (_cmd, args) => {
                        failed.push(args);
                        throw Object.assign(new Error(), {
                            stderr: 'checksum mismatch',
                        });
                    },
                }),
            { code: 'SCHEMA_CHECKSUM_MISMATCH' }
        );
        assert.equal(failed.length, 2);
        assert.deepEqual(failed[1], ['rm', '-f', 'owned-atlas']);
        assert.throws(
            () =>
                replayAtlas({
                    source,
                    files,
                    workspace,
                    database: 'fixture',
                    runtime: {
                        container: 'owned',
                        connectionUrl: () => 'local',
                    },
                    run: () => {
                        throw new SyncEnvironmentError(
                            'DOCKER_UNAVAILABLE',
                            'Docker unavailable'
                        );
                    },
                }),
            { code: 'DOCKER_UNAVAILABLE' }
        );
        assert.ok(
            !atlasDockerArguments({
                container: 'owned',
                workspace,
                command: [],
            })
                .join(' ')
                .includes('docker.sock')
        );
    } finally {
        rmSync(workspace, { recursive: true, force: true });
    }
});

test(
    'native Atlas applies txmode migrations and rejects modified checksums in a real isolated PostgreSQL',
    { skip: process.env.LOCAL_ERD_ATLAS_TEST !== '1', timeout: 300000 },
    async () => {
        const workspace = mkdtempSync('/tmp/keeperd-atlas-live-');
        const run = (cmd, args, input) =>
            execFileSync(cmd, args, {
                input,
                encoding: 'utf8',
                timeout: 240000,
                maxBuffer: 16 * 1024 * 1024,
                stdio: ['pipe', 'pipe', 'pipe'],
            });
        const runtime = createDatabaseRuntime({
            databaseType: 'postgresql',
            container: `keeperd-atlas-test-${process.pid}`,
            run,
        });
        try {
            writeFileSync(
                workspace + '/001.sql',
                'CREATE TABLE users(id bigint PRIMARY KEY);'
            );
            writeFileSync(
                workspace + '/002.sql',
                '-- atlas:txmode none\n\nCREATE INDEX CONCURRENTLY users_id ON users(id);'
            );
            run('docker', [
                'run',
                '--rm',
                '--network',
                'none',
                '--mount',
                `type=bind,src=${workspace},dst=/fixture`,
                atlasImage,
                'migrate',
                'hash',
                '--dir',
                'file:///fixture',
            ]);
            const files = new Map(
                ['001.sql', '002.sql', 'atlas.sum'].map((name) => [
                    name,
                    readFileSync(workspace + '/' + name, 'utf8'),
                ])
            );
            const replay = {
                runner: 'atlas',
                files: [...files.keys()],
                atlas: { mode: 'versioned', targets: ['.'] },
            };
            await runtime.start();
            runtime.createDatabase('fixture');
            replayAtlas({
                source: replay,
                files,
                runtime,
                database: 'fixture',
                workspace,
                run,
            });
            const metadata = runtime.introspect('fixture');
            assert.deepEqual(
                metadata.tables.map((t) => t.name),
                ['users']
            );
            assert.ok(metadata.indexes.some((i) => i.name === 'users_id'));
            files.set(
                '001.sql',
                files.get('001.sql') + '\nCREATE TABLE corrupted(id int);'
            );
            assert.throws(
                () =>
                    replayAtlas({
                        source: replay,
                        files,
                        runtime,
                        database: 'fixture',
                        workspace,
                        run,
                    }),
                { code: 'SCHEMA_CHECKSUM_MISMATCH' }
            );
            assert.deepEqual(
                runtime.introspect('fixture').tables.map((t) => t.name),
                ['users']
            );
        } finally {
            runtime.stop();
            rmSync(workspace, { recursive: true, force: true });
        }
    }
);

test(
    'native Atlas input and controlled config stay readable under a restrictive umask',
    { skip: process.platform === 'win32' },
    () => {
        const workspace = mkdtempSync('/tmp/keeperd-atlas-permissions-');
        const old = process.umask(0o077);
        try {
            const source = {
                runner: 'atlas',
                files: ['migrations/nested/001.sql', 'migrations/atlas.sum'],
                atlas: { mode: 'versioned', targets: ['migrations'] },
            };
            replayAtlas({
                source,
                workspace,
                files: new Map([
                    [
                        'migrations/nested/001.sql',
                        'CREATE TABLE users(id int);',
                    ],
                    ['migrations/atlas.sum', 'h1:fixture'],
                ]),
                runtime: { container: 'owned', connectionUrl: () => 'local' },
                database: 'fixture',
                run: () => '',
            });
            for (const directory of ['', '/migrations', '/migrations/nested'])
                assert.equal(
                    statSync(workspace + directory).mode & 0o777,
                    0o755
                );
            assert.equal(
                statSync(workspace + '/.keeperd-runner.hcl').mode & 0o777,
                0o644
            );
            assert.equal(
                statSync(workspace + '/migrations/nested/001.sql').mode & 0o777,
                0o644
            );
        } finally {
            process.umask(old);
            rmSync(workspace, { recursive: true, force: true });
        }
    }
);

test('declaration dev database names remain distinct for long branch and comparison names', async () => {
    const { atlasDevDatabaseName } = await import('./atlas-replay.mjs');
    const key = 'repo-' + 'a'.repeat(24) + '-branch-' + 'b'.repeat(24);
    assert.notEqual(
        atlasDevDatabaseName(key),
        atlasDevDatabaseName(key + '_base')
    );
    assert.ok(atlasDevDatabaseName(key).length <= 63);
});

test('Atlas auth and timeout failures remain actionable and remove only the owned runner', () => {
    const workspace = mkdtempSync('/tmp/keeperd-atlas-error-');
    try {
        for (const [failure, code] of [
            [
                Object.assign(new Error('private raw detail'), {
                    stderr: "functions and procedures are available to logged-in users only. Use 'atlas login' to access this feature",
                }),
                'SCHEMA_RUNNER_AUTH_REQUIRED',
            ],
            [
                Object.assign(new Error('spawnSync docker ETIMEDOUT'), {
                    code: 'ETIMEDOUT',
                    signal: 'SIGTERM',
                }),
                'SCHEMA_REPLAY_TIMEOUT',
            ],
        ]) {
            const commands = [];
            assert.throws(
                () =>
                    replayAtlas({
                        source,
                        workspace,
                        files: new Map(
                            source.files.map((name) => [name, 'fixture'])
                        ),
                        database: 'fixture',
                        runtime: {
                            container: 'owned-fixture',
                            connectionUrl: () => 'local',
                        },
                        run: (_cmd, args) => {
                            commands.push(args);
                            throw failure;
                        },
                    }),
                (error) => {
                    assert.equal(error.code, code);
                    assert.equal(error.cause, failure);
                    assert.match(error.message, /기존 ERD는 유지/);
                    assert.ok(!error.message.includes('private raw detail'));
                    return true;
                }
            );
            assert.equal(commands.length, 2);
            assert.ok(commands[0].includes('validate'));
            assert.deepEqual(commands[1], ['rm', '-f', 'owned-fixture-atlas']);
        }
    } finally {
        rmSync(workspace, { recursive: true, force: true });
    }
});

test(
    'native Atlas declaration preserves tables and refuses gated views/functions explicitly',
    {
        skip: process.env.LOCAL_ERD_ATLAS_TEST !== '1',
        timeout: 300000,
    },
    async () => {
        const workspace = mkdtempSync('/tmp/keeperd-atlas-declaration-');
        const run = (cmd, args, input) =>
            execFileSync(cmd, args, {
                input,
                encoding: 'utf8',
                timeout: 120000,
                maxBuffer: 16 * 1024 * 1024,
                stdio: ['pipe', 'pipe', 'pipe'],
            });
        const runtime = createDatabaseRuntime({
            databaseType: 'postgresql',
            container: `keeperd-atlas-declaration-test-${process.pid}`,
            run,
        });
        try {
            await runtime.start();
            // Same prefix, different long target names, like head/base comparisons.
            const database = 'keeperd_' + 'a'.repeat(45);
            for (const suffix of ['', '_base']) {
                runtime.createDatabase(database + suffix);
                replayAtlas({
                    source: {
                        files: ['schema.sql'],
                        atlas: { mode: 'declarative', targets: ['schema.sql'] },
                    },
                    files: new Map([
                        [
                            'schema.sql',
                            'CREATE TABLE example(id int PRIMARY KEY);',
                        ],
                    ]),
                    runtime,
                    database: database + suffix,
                    workspace,
                    run,
                });
                assert.deepEqual(
                    runtime
                        .introspect(database + suffix)
                        .tables.map((t) => t.name),
                    ['example']
                );
            }
            for (const [name, sql] of [
                [
                    'view_fixture',
                    'CREATE TABLE example(id int); CREATE VIEW example_view AS SELECT id FROM example;',
                ],
                [
                    'function_fixture',
                    'CREATE FUNCTION fixture() RETURNS int LANGUAGE SQL AS $$ SELECT 1 $$;',
                ],
            ]) {
                runtime.createDatabase(name);
                assert.throws(
                    () =>
                        replayAtlas({
                            source: {
                                files: ['schema.sql'],
                                atlas: {
                                    mode: 'declarative',
                                    targets: ['schema.sql'],
                                },
                            },
                            files: new Map([['schema.sql', sql]]),
                            runtime,
                            database: name,
                            workspace,
                            run,
                        }),
                    { code: 'SCHEMA_RUNNER_AUTH_REQUIRED' }
                );
            }
            // A timed-out docker client must not leave its server-side runner alive.
            rmSync(workspace + '/schema.sql');
            runtime.createDatabase('timeout_fixture');
            const files = new Map([['001.sql', 'SELECT pg_sleep(30);']]);
            writeFileSync(workspace + '/001.sql', files.get('001.sql'));
            run('docker', [
                'run',
                '--rm',
                '--network',
                'none',
                '--mount',
                `type=bind,src=${workspace},dst=/fixture`,
                atlasImage,
                'migrate',
                'hash',
                '--dir',
                'file:///fixture',
            ]);
            files.set(
                'atlas.sum',
                readFileSync(workspace + '/atlas.sum', 'utf8')
            );
            assert.throws(
                () =>
                    replayAtlas({
                        source: {
                            files: [...files.keys()],
                            atlas: { mode: 'versioned', targets: ['.'] },
                        },
                        files,
                        runtime,
                        database: 'timeout_fixture',
                        workspace,
                        run: (cmd, args) =>
                            args.includes('apply')
                                ? execFileSync(cmd, args, {
                                      encoding: 'utf8',
                                      timeout: 3000,
                                      stdio: ['pipe', 'pipe', 'pipe'],
                                  })
                                : run(cmd, args),
                    }),
                { code: 'SCHEMA_REPLAY_TIMEOUT' }
            );
            // Docker may return while --rm finalizes removal after SIGTERM.
            let removed = false;
            for (let attempt = 0; attempt < 30; attempt++) {
                try {
                    run('docker', ['inspect', `${runtime.container}-atlas`]);
                } catch {
                    removed = true;
                    break;
                }
                await new Promise((resolve) => setTimeout(resolve, 100));
            }
            assert.ok(removed, 'owned timed-out Atlas runner must be removed');
        } finally {
            runtime.stop();
            rmSync(workspace, { recursive: true, force: true });
        }
    }
);
