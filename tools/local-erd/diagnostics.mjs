import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, chmodSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
    diagnosticExceptions,
    diagnosticErrorContext,
} from './diagnostics-error.mjs';
import { stateDirectory } from './state-paths.mjs';
import { readKeeperdVersion } from './keeperd-version.mjs';
import {
    diagnosticContext,
    diagnosticFailure,
    isExpectedDiagnostic,
} from './diagnostics-schema.js';

const hour = 3600000;
const maxEvents = 100;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const id = () => randomUUID().replaceAll('-', '');
const safeFile = (file) => {
    try {
        if (!lstatSync(file).isFile()) throw new Error('Not a regular file');
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
};

export function sentryTarget(value) {
    try {
        const url = new URL(value);
        const parts = url.pathname.split('/').filter(Boolean);
        const project = parts.pop();
        if (
            url.protocol !== 'https:' ||
            !/^[a-zA-Z0-9]+$/.test(url.username) ||
            url.password ||
            url.search ||
            url.hash ||
            !/^\d+$/.test(project ?? '') ||
            parts.some((part) => !/^[a-zA-Z0-9_-]+$/.test(part))
        )
            return null;
        const key = url.username;
        const dsn = url.href;
        url.username = '';
        url.pathname = `/${[...parts, 'api', project, 'envelope', ''].join('/')}`;
        return {
            dsn,
            key,
            endpoint: url.href,
            host: url.host,
            hash: digest(dsn),
        };
    } catch {
        return null;
    }
}

function configuredDsn(environment) {
    if (environment.KEEPERD_SENTRY_DSN !== undefined)
        return environment.KEEPERD_SENTRY_DSN;
    try {
        return JSON.parse(
            readFileSync(
                new URL('./diagnostics-config.json', import.meta.url),
                'utf8'
            )
        ).sentryDsn;
    } catch {
        return null;
    }
}

function retryDelay(response, now) {
    let delay = 0;
    for (const entry of (
        response.headers.get('x-sentry-rate-limits') ?? ''
    ).split(',')) {
        const [seconds, categories] = entry.trim().split(':');
        if (
            (!categories || categories.split(';').includes('error')) &&
            Number.isFinite(Number(seconds))
        )
            delay = Math.max(delay, Number(seconds) * 1000);
    }
    if (response.status === 429) {
        const retry = response.headers.get('retry-after');
        const parsed = Number(retry);
        delay = Math.max(
            delay,
            retry && Number.isFinite(parsed)
                ? parsed * 1000
                : Math.max(60000, Date.parse(retry) - now || 0)
        );
    }
    return Math.min(24 * hour, Math.max(0, delay));
}

// Diagnostics have their own small database; workspace transactions are untouched.
export function createDiagnostics({
    state = stateDirectory(),
    environment = process.env,
    dsn,
    fetchImpl = globalThis.fetch,
    now = Date.now,
    timeoutMs = 1500,
} = {}) {
    let db;
    let closed = false;
    let context = { component: 'cli', operation: 'sync', stage: 'validate' };
    const breadcrumbs = [];
    const active = new Set();
    let version = 'unknown';
    try {
        version = readKeeperdVersion();
    } catch {
        /* Minimal fixtures have no version. */
    }
    const target = () => sentryTarget(dsn ?? configuredDsn(environment));
    const database = () => {
        if (closed) throw new Error('Diagnostics closed');
        if (db) return db;
        mkdirSync(state, { recursive: true, mode: 0o700 });
        if (!lstatSync(state).isDirectory())
            throw new Error('Invalid state directory');
        const file = path.join(state, 'diagnostics.sqlite');
        for (const suffix of ['', '-wal', '-shm']) safeFile(file + suffix);
        const opened = new DatabaseSync(file);
        try {
            chmodSync(file, 0o600);
            opened.exec(`PRAGMA busy_timeout=100; PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL, delivery TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS limits (key TEXT PRIMARY KEY, value INTEGER NOT NULL);`);
            opened.exec(
                'CREATE TABLE IF NOT EXISTS receipts (token TEXT PRIMARY KEY, at INTEGER NOT NULL, body TEXT NOT NULL)'
            );
            db = opened;
            return db;
        } catch (error) {
            opened.close();
            throw error;
        }
    };
    const quiet = (fn, fallback) => {
        try {
            return fn();
        } catch {
            return fallback;
        }
    };
    const status = () =>
        quiet(
            () => {
                const endpoint = target();
                return {
                    available: true,
                    configured: Boolean(endpoint),
                    enabled: Boolean(endpoint),
                    mode: 'automatic',
                    destination: endpoint?.host ?? null,
                    privacyVersion: 2,
                    localLimit: maxEvents,
                    localEvents: database()
                        .prepare('SELECT count(*) AS n FROM events')
                        .get().n,
                };
            },
            {
                available: false,
                configured: false,
                enabled: false,
                destination: null,
            }
        );
    const readLimit = (key) =>
        database().prepare('SELECT value FROM limits WHERE key=?').get(key)
            ?.value ?? 0;
    const writeLimit = (key, value) =>
        database()
            .prepare('INSERT OR REPLACE INTO limits VALUES (?,?)')
            .run(key, value);
    // In-flight responses and other processes must never shorten a limit.
    const extendCooldown = (until) =>
        database()
            .prepare(
                'INSERT INTO limits(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=MAX(limits.value,excluded.value)'
            )
            .run('cooldown', until);
    const transaction = (fn) => {
        database().exec('BEGIN IMMEDIATE');
        try {
            const value = fn();
            database().exec('COMMIT');
            return value;
        } catch (error) {
            database().exec('ROLLBACK');
            throw error;
        }
    };
    const updateDelivery = (seq, value) =>
        quiet(() =>
            database()
                .prepare('UPDATE events SET delivery=? WHERE seq=?')
                .run(value, seq)
        );

    const record = (input, fatal = false) =>
        quiet(
            () =>
                transaction(() => {
                    const exceptions = diagnosticExceptions(input);
                    const failure = {
                        ...diagnosticFailure({
                            ...context,
                            ...input,
                            errorType:
                                exceptions.at(-1)?.type ?? input.errorType,
                        }),
                        ...diagnosticErrorContext(input),
                        ...(exceptions.length ? { exceptions } : {}),
                    };
                    const site = exceptions.at(-1)?.stacktrace?.frames.at(-1);
                    const token = environment.KEEPERD_DIAGNOSTICS_COMMAND;
                    if (/^[a-f0-9]{32}$/.test(token ?? '')) {
                        database()
                            .prepare(
                                'INSERT OR REPLACE INTO receipts VALUES (?,?,?)'
                            )
                            .run(
                                token,
                                now(),
                                JSON.stringify({
                                    failure,
                                    fatal: fatal === true,
                                })
                            );
                        database().exec(
                            'DELETE FROM receipts WHERE token NOT IN (SELECT token FROM receipts ORDER BY at DESC LIMIT 100)'
                        );
                    }
                    const event = {
                        event_id: id(),
                        timestamp: now() / 1000,
                        platform: 'javascript',
                        level: isExpectedDiagnostic(failure)
                            ? 'warning'
                            : 'error',
                        logger: 'keeperd.diagnostics',
                        release: `keeperd@${version}`,
                        environment: 'installed',
                        message: `KeepERD ${failure.code}`,
                        ...(exceptions.length
                            ? { exception: { values: exceptions } }
                            : {}),
                        fingerprint: [
                            'keeperd',
                            failure.component,
                            failure.code,
                            failure.stage,
                            failure.database ?? 'none',
                            failure.errorType,
                            ...(site
                                ? [
                                      `${site.filename}:${site.lineno}:${site.colno}`,
                                  ]
                                : []),
                        ],
                        tags: {
                            component: failure.component,
                            operation: failure.operation,
                            stage: failure.stage,
                            code: failure.code,
                            ...(failure.database
                                ? { database: failure.database }
                                : {}),
                            os: process.platform,
                            arch: process.arch,
                            node: process.versions.node,
                            error_type: failure.errorType,
                        },
                        contexts: {
                            diagnostic: {
                                privacy_version: 2,
                                elapsed_ms: failure.elapsedMs ?? 0,
                                ...(failure.httpStatus
                                    ? { http_status: failure.httpStatus }
                                    : {}),
                                ...(failure.systemCode
                                    ? { system_code: failure.systemCode }
                                    : {}),
                            },
                        },
                        breadcrumbs: {
                            values: breadcrumbs.map((entry) => ({
                                timestamp: entry.timestamp,
                                category: 'keeperd',
                                level: 'info',
                                message: entry.stage,
                                data: entry,
                            })),
                        },
                    };
                    const seq = Number(
                        database()
                            .prepare(
                                'INSERT INTO events(body,delivery) VALUES (?,?)'
                            )
                            .run(JSON.stringify(event), 'local').lastInsertRowid
                    );
                    database()
                        .prepare(
                            'DELETE FROM events WHERE seq NOT IN (SELECT seq FROM events ORDER BY seq DESC LIMIT ?)'
                        )
                        .run(maxEvents);
                    return { event, seq };
                }),
            null
        );

    const capture = async (input = {}) => {
        const recorded = record(input);
        if (!recorded) return { recorded: false, delivery: 'unavailable' };
        const { event, seq } = recorded;
        const endpoint = target();
        const reservation = quiet(
            () =>
                transaction(() => {
                    if (!endpoint || event.level !== 'error') return null;
                    const time = now();
                    const key = digest(event.fingerprint.join(':'));
                    if (readLimit('cooldown') > time || readLimit(key) > time)
                        return null;
                    if (time - readLimit('window') >= hour) {
                        writeLimit('window', time);
                        writeLimit('count', 0);
                    }
                    if (readLimit('count') >= 20) return null;
                    writeLimit('count', readLimit('count') + 1);
                    writeLimit(key, time + 300000);
                    // Expire old fingerprints so the quota database stays bounded too.
                    database()
                        .prepare(
                            'DELETE FROM limits WHERE length(key)=64 AND value<=?'
                        )
                        .run(time);
                    return true;
                }),
            null
        );
        if (reservation === null)
            return {
                recorded: true,
                eventId: event.event_id,
                delivery: 'local',
            };
        const controller = new AbortController();
        active.add(controller);
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        let delivery = 'failed';
        try {
            const body = [
                JSON.stringify({
                    event_id: event.event_id,
                    dsn: endpoint.dsn,
                    sent_at: new Date(now()).toISOString(),
                }),
                JSON.stringify({ type: 'event' }),
                JSON.stringify(event),
                '',
            ].join('\n');
            const response = await fetchImpl(endpoint.endpoint, {
                method: 'POST',
                redirect: 'error',
                signal: controller.signal,
                headers: {
                    'Content-Type': 'application/x-sentry-envelope',
                    'X-Sentry-Auth': `Sentry sentry_version=7,sentry_client=keeperd/${version},sentry_key=${endpoint.key}`,
                },
                body,
            });
            const delay = retryDelay(response, now());
            if (delay) quiet(() => extendCooldown(now() + delay));
            // Bodies may contain ingestion diagnostics; they are never retained.
            await response.body?.cancel();
            delivery = response.ok ? 'sent' : 'failed';
        } catch {
            delivery = controller.signal.aborted ? 'cancelled' : 'failed';
        } finally {
            clearTimeout(timer);
            active.delete(controller);
            updateDelivery(seq, delivery);
        }
        return { recorded: true, eventId: event.event_id, delivery };
    };

    return {
        status,
        capture,
        note(input) {
            context = diagnosticContext({ ...context, ...input });
            breadcrumbs.push({ ...context, timestamp: now() / 1000 });
            if (breadcrumbs.length > 20) breadcrumbs.shift();
        },
        record(input, { fatal = false } = {}) {
            return record(input, fatal)?.event.event_id ?? null;
        },
        takeReceipt(token) {
            if (!/^[a-f0-9]{32}$/.test(token ?? '')) return null;
            return quiet(
                () =>
                    transaction(() => {
                        const row = database()
                            .prepare('SELECT body FROM receipts WHERE token=?')
                            .get(token);
                        database()
                            .prepare('DELETE FROM receipts WHERE token=?')
                            .run(token);
                        return row ? JSON.parse(row.body) : null;
                    }),
                null
            );
        },
        recent() {
            return quiet(
                () =>
                    database()
                        .prepare(
                            'SELECT body,delivery FROM events ORDER BY seq DESC LIMIT ?'
                        )
                        .all(maxEvents)
                        .map((row) => ({
                            event: JSON.parse(row.body),
                            delivery: row.delivery,
                        })),
                []
            );
        },
        clear() {
            return quiet(() => {
                database().exec('DELETE FROM events');
                return true;
            }, false);
        },
        close() {
            for (const controller of active) controller.abort();
            quiet(() => db?.close());
            db = undefined;
            closed = true;
        },
    };
}
