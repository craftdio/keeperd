import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    mkdtempSync,
    rmSync,
    existsSync,
    writeFileSync,
    mkdirSync,
    copyFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDiagnostics } from './diagnostics.mjs';

const cli = fileURLToPath(new URL('../../bin/keeperd.mjs', import.meta.url));
test('actual CLI inspection and failed commands preserve exit status without retaining input', (t) => {
    const state = mkdtempSync(path.join(tmpdir(), 'keeperd-diagnostics-cli-'));
    t.after(() => rmSync(state, { recursive: true, force: true }));
    const run = (...args) =>
        spawnSync(process.execPath, [cli, ...args], {
            env: {
                ...process.env,
                KEEPERD_STATE_DIR: state,
                KEEPERD_SENTRY_DSN: '',
            },
            encoding: 'utf8',
            timeout: 5000,
        });
    assert.equal(run('diagnostics', '--help').status, 0);
    assert.equal(existsSync(path.join(state, 'diagnostics.sqlite')), false);
    assert.equal(
        JSON.parse(run('diagnostics', 'status').stdout).enabled,
        false
    );
    assert.equal(run('diagnostics', 'enable').status, 1);
    assert.equal(run('diagnostics', 'test').status, 1);
    const sync = run('sync', '--local=', '--branch=main');
    assert.equal(sync.status, 1);
    const error = JSON.parse(sync.stderr.trim().split('\n').at(-1));
    assert.equal(error.code, 'SYNC_FAILED');
    assert.match(error.diagnosticEventId, /^[a-f0-9]{32}$/);
    const secret = '--PRIVATE_SQL_SECRET=/Users/private/token';
    assert.equal(run('start', secret).status, 1);
    const fatal = spawnSync(process.execPath, [cli, 'start', '--no-open'], {
        env: {
            ...process.env,
            KEEPERD_STATE_DIR: state,
            KEEPERD_SENTRY_DSN: '',
            LOCAL_ERD_PORT: 'invalid',
        },
        encoding: 'utf8',
        timeout: 5000,
    });
    assert.equal(fatal.status, 1);
    const exported = run('diagnostics', 'export');
    assert.equal(exported.status, 0);
    assert.equal(exported.stdout.includes(secret), false);
    const records = JSON.parse(exported.stdout).records;
    assert.equal(records[0].event.tags.code, 'UNEXPECTED_ERROR');
    assert.equal(records[0].event.tags.stage, 'startup');
    assert.ok(
        records.some((record) => record.event.tags.code === 'SYNC_FAILED')
    );
    assert.ok(
        records.some(
            (record) => record.event.tags.code === 'SERVER_START_FAILED'
        )
    );
    assert.ok(records.every((record) => record.delivery === 'local'));
    assert.equal(run('diagnostics', 'disable').status, 1);
    assert.equal(run('diagnostics', 'clear').status, 0);
    assert.deepEqual(
        JSON.parse(run('diagnostics', 'export').stdout).records,
        []
    );
    const invalidState = path.join(state, 'file-not-directory');
    writeFileSync(invalidState, '');
    for (const command of ['export', 'clear']) {
        const failed = spawnSync(
            process.execPath,
            [cli, 'diagnostics', command],
            {
                env: {
                    ...process.env,
                    KEEPERD_STATE_DIR: invalidState,
                    KEEPERD_SENTRY_DSN: '',
                },
                encoding: 'utf8',
            }
        );
        assert.equal(failed.status, 1);
    }
});

test('actual wrapper consumes child receipts without stderr interception and preserves fatal context', (t) => {
    const root = mkdtempSync(
        path.join(tmpdir(), 'keeperd-diagnostics-wrapper-')
    );
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(path.join(root, 'bin'));
    const tools = path.join(root, 'tools/local-erd');
    mkdirSync(tools, { recursive: true });
    copyFileSync(cli, path.join(root, 'bin/keeperd.mjs'));
    writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
    for (const name of [
        'node-runtime.mjs',
        'keeperd-version.mjs',
        'state-paths.mjs',
        'diagnostics.mjs',
        'diagnostics-error.mjs',
        'diagnostics-schema.js',
    ])
        copyFileSync(new URL(name, import.meta.url), path.join(tools, name));
    writeFileSync(
        path.join(tools, 'init.mjs'),
        `import { createDiagnostics } from './diagnostics.mjs';
const reporter = createDiagnostics();
await reporter.capture({component:'sync',operation:'sync',stage:'discover',code:'SCHEMA_SELECTION_REQUIRED'});
reporter.close(); process.exitCode=1;`
    );
    writeFileSync(
        path.join(tools, 'server.mjs'),
        `import { createDiagnostics } from './diagnostics.mjs';
const reporter = createDiagnostics();
process.on('uncaughtExceptionMonitor', () => reporter.record({component:'server',operation:'start',stage:'request',code:'UNEXPECTED_ERROR',errorType:'TypeError'}, {fatal:true}));
throw new TypeError('PRIVATE_FATAL_ERROR_SQL_/Users/person');`
    );
    const state = path.join(root, 'state');
    const run = (command) =>
        spawnSync(
            process.execPath,
            [path.join(root, 'bin/keeperd.mjs'), command],
            {
                env: {
                    ...process.env,
                    KEEPERD_STATE_DIR: state,
                    KEEPERD_SENTRY_DSN: '',
                },
                encoding: 'utf8',
                timeout: 5000,
            }
        );
    assert.equal(run('init').status, 1);
    const reporter = createDiagnostics({ state, dsn: '' });
    t.after(() => reporter.close());
    assert.equal(reporter.recent().length, 1);
    assert.equal(
        reporter.recent()[0].event.tags.code,
        'SCHEMA_SELECTION_REQUIRED'
    );
    assert.equal(run('start').status, 1);
    const records = reporter.recent();
    assert.equal(records.length, 3);
    assert.equal(records[0].event.tags.component, 'server');
    assert.equal(records[0].event.tags.stage, 'request');
    assert.equal(records[0].event.tags.error_type, 'TypeError');
    assert.equal(
        JSON.stringify(records).includes('PRIVATE_FATAL_ERROR'),
        false
    );
    assert.equal(
        JSON.stringify(records).includes('DIAGNOSTICS_COMMAND'),
        false
    );
    writeFileSync(path.join(tools, 'sync.mjs'), 'process.exitCode=1;');
    assert.equal(run('sync').status, 1);
    assert.equal(reporter.recent()[0].event.tags.code, 'SYNC_PROCESS_FAILED');
});
