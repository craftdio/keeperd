import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    mkdtempSync,
    rmSync,
    readFileSync,
    writeFileSync,
    chmodSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { createDiagnostics, sentryTarget } from './diagnostics.mjs';
import {
    diagnosticFailure,
    isExpectedDiagnostic,
} from './diagnostics-schema.js';

const dsn = 'https://public@ingest.example.invalid/42';
function fixture(t, options = {}) {
    const state = mkdtempSync(path.join(tmpdir(), 'keeperd-diagnostics-'));
    const reporter = createDiagnostics({
        state,
        dsn,
        fetchImpl: async () => new Response(''),
        ...options,
    });
    t.after(() => {
        reporter.close();
        rmSync(state, { recursive: true, force: true });
    });
    return { reporter, state };
}
const failure = {
    component: 'sync',
    operation: 'sync',
    stage: 'replay',
    database: 'mysql',
    code: 'SCHEMA_REPLAY_FAILED',
};

test('known replay errors retain their fixed codes and ordinary gates do not alert', () => {
    for (const name of [
        'sync.mjs',
        'schema-replay.mjs',
        'database-detection.mjs',
        'database-replay.mjs',
        'local-source.mjs',
        'sync-errors.mjs',
    ]) {
        const source = readFileSync(
            fileURLToPath(new URL(name, import.meta.url)),
            'utf8'
        );
        for (const match of source.matchAll(
            /(?:LocalSourceError|SchemaReplayError|SyncEnvironmentError)\(\s*['"]([A-Z_0-9]+)['"]/g
        ))
            assert.equal(diagnosticFailure({ code: match[1] }).code, match[1]);
    }
    assert.equal(
        isExpectedDiagnostic(
            diagnosticFailure({ code: 'GITHUB_AUTH_REJECTED' })
        ),
        false
    );
    for (const code of [
        'SCHEMA_SELECTION_REQUIRED',
        'SCHEMA_SELECTION_STALE',
        'DATABASE_LICENSE_REQUIRED',
        'DATABASE_PLATFORM_UNSUPPORTED',
    ])
        assert.equal(isExpectedDiagnostic(diagnosticFailure({ code })), true);
});

test('only allowed diagnostic values survive, including fields inside breadcrumbs', async (t) => {
    const { reporter, state } = fixture(t);
    const secret =
        'PRIVATE_SQL_https://token@github.com/company/repo_/Users/person/table';
    reporter.note({
        ...failure,
        message: secret,
        repository: secret,
        stage: secret,
    });
    await reporter.capture({
        ...failure,
        message: secret,
        stack: secret,
        errorType: secret,
        database: secret,
        code: secret,
        extra: { sql: secret },
    });
    const serialized = JSON.stringify(reporter.recent());
    assert.equal(serialized.includes(secret), false);
    assert.equal(
        readFileSync(path.join(state, 'diagnostics.sqlite')).includes(
            Buffer.from(secret)
        ),
        false
    );
    const event = reporter.recent()[0].event;
    assert.equal(event.tags.code, 'UNEXPECTED_ERROR');
    assert.equal(event.tags.error_type, 'Error');
    assert.equal(event.tags.database, undefined);
    assert.equal(event.user, undefined);
    assert.equal(event.request, undefined);
    assert.equal(event.exception, undefined);
    assert.equal(
        diagnosticFailure({ code: '/Users/person/private' }).code,
        'UNEXPECTED_ERROR'
    );
});

test('new errors send automatically while missing or invalid destinations remain local', async (t) => {
    let sends = 0;
    const { reporter, state } = fixture(t, {
        fetchImpl: async () => {
            sends++;
            return new Response('');
        },
    });
    assert.equal(reporter.status().enabled, true);
    assert.equal(reporter.status().mode, 'automatic');
    assert.equal(reporter.configure, undefined);
    assert.equal((await reporter.capture(failure)).delivery, 'sent');
    assert.equal(sends, 1);
    const missing = createDiagnostics({ state, environment: {}, dsn: '' });
    t.after(() => missing.close());
    assert.equal(missing.status().configured, false);
    assert.equal((await missing.capture(failure)).delivery, 'local');
    for (const invalid of [
        'http://public@host/1',
        'https://public:secret@host/1',
        'https://host/1',
        'https://public@host/project',
        'https://public@host/1?token=secret',
    ])
        assert.equal(sentryTarget(invalid), null, invalid);
    assert.equal(
        sentryTarget('https://public@host/prefix/1').endpoint,
        'https://host/prefix/api/1/envelope/'
    );
});

test('real HTTP collector receives a new automatic event without replaying local history', async (t) => {
    const requests = [];
    const server = createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        requests.push({ headers: req.headers, body, method: req.method });
        res.writeHead(200).end('{}');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    let target;
    const { reporter } = fixture(t, {
        fetchImpl: (url, options) => {
            target = url;
            return fetch(`http://127.0.0.1:${server.address().port}`, options);
        },
    });
    reporter.record(failure);
    reporter.note({ ...failure, stage: 'database-start' });
    reporter.note({ ...failure, stage: 'replay', elapsedMs: 1234 });
    const result = await reporter.capture(failure);
    assert.equal(result.delivery, 'sent');
    assert.equal(requests.length, 1);
    assert.equal(target, 'https://ingest.example.invalid/api/42/envelope/');
    const [header, item, event] = requests[0].body
        .trim()
        .split('\n')
        .map(JSON.parse);
    assert.equal(header.event_id, event.event_id);
    assert.match(event.event_id, /^[a-f0-9]{32}$/);
    assert.equal(item.type, 'event');
    assert.equal(header.dsn, dsn);
    assert.equal(event.tags.database, 'mysql');
    assert.equal(event.breadcrumbs.values.length, 2);
    assert.equal(
        requests[0].headers['content-type'],
        'application/x-sentry-envelope'
    );
    assert.match(requests[0].headers['x-sentry-auth'], /sentry_key=public/);
    await reporter.capture({ ...failure, code: 'SCHEMA_SELECTION_REQUIRED' });
    assert.equal(requests.length, 1);
});

test('automatic reporting survives restart and ignores legacy consent settings', async (t) => {
    const { reporter, state } = fixture(t);
    reporter.status();
    const old = new DatabaseSync(path.join(state, 'diagnostics.sqlite'));
    old.exec(
        'CREATE TABLE settings (id INTEGER PRIMARY KEY, enabled INTEGER, generation INTEGER, target TEXT); INSERT INTO settings VALUES (1,0,5,NULL);'
    );
    old.close();
    const other = createDiagnostics({ state, dsn });
    const changed = createDiagnostics({
        state,
        dsn: 'https://other@ingest.example.invalid/43',
    });
    t.after(() => {
        other.close();
        changed.close();
    });
    assert.equal(other.status().enabled, true);
    assert.equal(changed.status().enabled, true);
    assert.equal(other.configure, undefined);
});

test('closing the reporter cancels an active request and does not replay it', async (t) => {
    let started;
    const pending = new Promise((resolve) => {
        started = resolve;
    });
    const { reporter } = fixture(t, {
        fetchImpl: (_url, { signal }) =>
            new Promise((_resolve, reject) => {
                started();
                signal.addEventListener(
                    'abort',
                    () => reject(new Error('cancelled')),
                    { once: true }
                );
            }),
    });
    const sending = reporter.capture(failure);
    await pending;
    reporter.close();
    assert.equal((await sending).delivery, 'cancelled');
    assert.equal((await reporter.capture(failure)).recorded, false);
});

test('persistent deduplication, quota and Sentry rate limits bound sends across reporter instances', async (t) => {
    let time = 10 * 3600000;
    let sends = 0;
    const options = {
        now: () => time,
        fetchImpl: async () => {
            sends++;
            return new Response('', {
                status: sends === 1 ? 429 : 200,
                headers: sends === 1 ? { 'Retry-After': '60' } : {},
            });
        },
    };
    const { reporter, state } = fixture(t, options);
    assert.equal((await reporter.capture(failure)).delivery, 'failed');
    const other = createDiagnostics({ state, dsn, ...options });
    t.after(() => other.close());
    await other.capture({ ...failure, stage: 'publish' });
    assert.equal(sends, 1);
    time += 61000;
    await other.capture(failure); // The same failure is still deduplicated.
    assert.equal(sends, 1);
    for (const stage of [
        'startup',
        'validate',
        'fetch',
        'discover',
        'database-start',
        'replay',
        'introspect',
        'compare',
        'cleanup',
        'publish',
        'request',
        'render',
    ])
        for (const database of ['mysql', 'sqlite'])
            await other.capture({ ...failure, stage, database });
    assert.equal(sends, 20);
    time += 3600000;
    await other.capture(failure);
    assert.equal(sends, 21);
});

test('error-category rate limits are respected even on successful HTTP responses', async (t) => {
    let sends = 0;
    const { reporter } = fixture(t, {
        fetchImpl: async () => {
            sends++;
            return new Response('', {
                headers: { 'X-Sentry-Rate-Limits': '60:error:organization' },
            });
        },
    });
    await reporter.capture(failure);
    await reporter.capture({ ...failure, stage: 'cleanup' });
    assert.equal(sends, 1);
});

test('network failure, timeout, unusable storage and expected control flow cannot break the caller', async (t) => {
    const { reporter, state } = fixture(t, {
        timeoutMs: 20,
        fetchImpl: (_url, { signal }) =>
            new Promise((_resolve, reject) => {
                signal.addEventListener(
                    'abort',
                    () => reject(new Error('private remote detail')),
                    { once: true }
                );
            }),
    });
    assert.equal((await reporter.capture(failure)).delivery, 'cancelled');
    assert.equal(
        (
            await reporter.capture({
                ...failure,
                code: 'SCHEMA_SELECTION_REQUIRED',
            })
        ).delivery,
        'local'
    );
    const bad = path.join(state, 'not-a-directory');
    writeFileSync(bad, '');
    chmodSync(bad, 0o600);
    const unavailable = createDiagnostics({ state: bad, dsn });
    t.after(() => unavailable.close());
    assert.equal((await unavailable.capture(failure)).recorded, false);
    assert.equal(unavailable.status().enabled, false);
    assert.equal(unavailable.clear(), false);
});

test('local records and breadcrumbs are bounded and clearing never uploads history', async (t) => {
    const { reporter } = fixture(t, { dsn: '' });
    for (let i = 0; i < 130; i++) {
        reporter.note(failure);
        await reporter.capture(failure);
    }
    assert.equal(reporter.status().localEvents, 100);
    assert.equal(reporter.recent().length, 100);
    assert.equal(reporter.recent()[0].event.breadcrumbs.values.length, 20);
    reporter.clear();
    assert.equal(reporter.status().localEvents, 0);
});

test('500 diagnostics retain public failure sites and causes without raw subprocess or JSON secrets', async (t) => {
    const sent = [];
    const { reporter } = fixture(t, {
        fetchImpl: async (_url, request) => {
            sent.push(request.body);
            return new Response('');
        },
    });
    const secret = 'DEMO_TOKEN_PRIVATE_PASSWORD_42';
    let cause;
    try {
        JSON.parse(secret);
    } catch (error) {
        cause = error;
    }
    assert.ok(cause.message.includes(secret.slice(0, 8)));
    const error = new TypeError(
        `Cannot read properties of undefined (reading '${secret}')`,
        { cause }
    );
    const source = fileURLToPath(new URL('server.mjs', import.meta.url));
    error.stack = `${error.name}: ${error.message}\n    at ${secret} (${source}:88:9)\n    at /Users/${secret}/repo/server.mjs:5:2\n    at ${source}:12:3`;
    error.code = 'EACCES';
    error.stdout = secret;
    error.stderr = secret;
    await reporter.capture({
        ...failure,
        code: 'SERVER_REQUEST_FAILED',
        httpStatus: 500,
        error,
    });
    const event = reporter.recent()[0].event;
    assert.equal(event.contexts.diagnostic.http_status, 500);
    assert.equal(event.contexts.diagnostic.system_code, 'EACCES');
    assert.equal(event.exception.values[0].value, 'Invalid JSON input');
    const outer = event.exception.values.at(-1);
    assert.equal(outer.type, 'TypeError');
    assert.equal(outer.value, 'Cannot access a property of null or undefined');
    assert.deepEqual(outer.stacktrace.frames, [
        {
            filename: 'tools/local-erd/server.mjs',
            lineno: 12,
            colno: 3,
            in_app: true,
        },
        {
            filename: 'tools/local-erd/server.mjs',
            lineno: 88,
            colno: 9,
            in_app: true,
        },
    ]);
    assert.equal(sent.length, 1);
    assert.equal(JSON.stringify(reporter.recent()).includes(secret), false);
    assert.equal(sent[0].includes(secret), false);
    assert.equal(sent[0].includes(path.dirname(source)), false);

    let subprocess;
    try {
        execFileSync(
            process.execPath,
            [
                '-e',
                'process.exit(1)',
                `postgres://user:${secret}@db.invalid/example`,
            ],
            { stdio: 'pipe' }
        );
    } catch (error) {
        subprocess = error;
    }
    assert.ok(subprocess.message.includes(secret));
    await reporter.capture({ ...failure, error: subprocess });
    assert.equal(
        reporter.recent()[0].event.exception.values[0].value,
        'Error details omitted: unrecognized message'
    );
    assert.equal(JSON.stringify(reporter.recent()).includes(secret), false);
    assert.equal(sent.join('').includes(secret), false);
});

test('fixed messages survive verbatim, distinct app locations group separately, and forged receipts are revalidated', async (t) => {
    const { reporter } = fixture(t);
    const source = fileURLToPath(new URL('sync.mjs', import.meta.url));
    for (const line of [22, 33]) {
        const error = new RangeError('Maximum call stack size exceeded');
        error.stack = `RangeError: Maximum call stack size exceeded\n    at ${source}:${line}:7`;
        await reporter.capture({ ...failure, error });
    }
    const records = reporter.recent();
    assert.equal(records[0].delivery, 'sent');
    assert.equal(records[1].delivery, 'sent');
    assert.notDeepEqual(
        records[0].event.fingerprint,
        records[1].event.fingerprint
    );
    assert.equal(
        records[0].event.exception.values[0].value,
        'Maximum call stack size exceeded'
    );
    await reporter.capture({
        ...failure,
        httpStatus: 'SECRET',
        systemCode: 'SECRET',
        exceptions: [
            {
                type: 'SECRET',
                value: 'SECRET',
                stacktrace: {
                    frames: [
                        {
                            filename: '/Users/SECRET/server.mjs',
                            lineno: 1,
                            colno: 1,
                        },
                        {
                            filename: 'tools/local-erd/server.mjs',
                            lineno: 2,
                            colno: 3,
                            function: 'SECRET',
                            vars: { password: 'SECRET' },
                        },
                    ],
                },
            },
        ],
    });
    const event = reporter.recent()[0].event;
    assert.equal(JSON.stringify(event).includes('SECRET'), false);
    assert.deepEqual(event.exception.values[0].stacktrace.frames, [
        {
            filename: 'tools/local-erd/server.mjs',
            lineno: 2,
            colno: 3,
            in_app: true,
        },
    ]);
});

test('fatal child receipts retain sanitized error details and cyclic causes stay bounded', async (t) => {
    const token = 'a'.repeat(32);
    const { reporter } = fixture(t, {
        environment: { KEEPERD_DIAGNOSTICS_COMMAND: token },
    });
    const error = new Error('PRIVATE_TOKEN');
    error.cause = error;
    reporter.record({ ...failure, error, httpStatus: 500 }, { fatal: true });
    const receipt = reporter.takeReceipt(token);
    assert.equal(receipt.fatal, true);
    assert.equal(receipt.failure.exceptions.length, 1);
    assert.equal(JSON.stringify(receipt).includes('PRIVATE_TOKEN'), false);
    assert.equal(reporter.takeReceipt(token), null);
    await reporter.capture(receipt.failure);
    assert.equal(reporter.recent()[0].event.exception.values.length, 1);
});

test('out-of-order responses cannot shorten a cooldown shared by concurrent reporters', async (t) => {
    let time = 10 * 3600000;
    let sends = 0;
    const pending = [];
    const options = {
        now: () => time,
        fetchImpl: async () => {
            sends++;
            if (sends <= 2)
                return new Promise((resolve) => pending.push(resolve));
            return new Response('');
        },
    };
    const { reporter, state } = fixture(t, options);
    const other = createDiagnostics({ state, dsn, ...options });
    t.after(() => other.close());
    const first = reporter.capture(failure);
    const second = other.capture({ ...failure, stage: 'cleanup' });
    assert.equal(pending.length, 2);
    pending[0](
        new Response('', { status: 429, headers: { 'Retry-After': '60' } })
    );
    await first;
    pending[1](
        new Response('', {
            headers: { 'X-Sentry-Rate-Limits': '5:error:organization' },
        })
    );
    await second;
    time += 6000;
    assert.equal(
        (await other.capture({ ...failure, stage: 'publish' })).delivery,
        'local'
    );
    assert.equal(sends, 2);
    time += 55000;
    assert.equal(
        (await reporter.capture({ ...failure, stage: 'publish' })).delivery,
        'sent'
    );
    assert.equal(sends, 3);
});
