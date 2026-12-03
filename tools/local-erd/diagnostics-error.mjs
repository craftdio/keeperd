import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
// Only public application modules can identify a failure site. Never keep
// function names, absolute paths, source text, locals, or external frames.
const modules = new Set([
    'bin/keeperd.mjs',
    ...[
        'server',
        'sync',
        'init',
        'branches',
        'database-replay',
        'schema-replay',
        'local-source',
        'sync-errors',
        'state-lock',
        'state-paths',
        'workspace-store',
        'library-store',
        'atomic-publish',
        'local-branches',
        'local-branches-worker',
        'memory-cache',
        'git-credentials',
        'alembic-replay',
        'airflow-replay',
        'metadata-normalize',
        'metadata-queries',
        'node-runtime',
        'node-command',
        'build-state',
        'build',
        'migrate',
        'stop',
        'stop-control',
        'open-browser',
        'folder-picker',
        'keeperd-version',
        'diagnostics',
        'diagnostics-error',
        'diagnostics-api',
        'diagnostics-cli',
        'cli-command',
    ].map((name) => `tools/local-erd/${name}.mjs`),
]);
const types = new Set([
    'Error',
    'TypeError',
    'RangeError',
    'ReferenceError',
    'SyntaxError',
    'AbortError',
    'AggregateError',
    'LocalSourceError',
    'SchemaReplayError',
    'SyncEnvironmentError',
    'StateLockError',
]);
const systemCodes = new Set([
    'EACCES',
    'EPERM',
    'ENOENT',
    'ENOSPC',
    'EMFILE',
    'ENFILE',
    'EIO',
    'ETIMEDOUT',
    'ECONNREFUSED',
    'ECONNRESET',
    'ENOTFOUND',
    'EAI_AGAIN',
    'EADDRINUSE',
    'EPIPE',
    'ERR_MODULE_NOT_FOUND',
    'ERR_INVALID_ARG_TYPE',
    'SQLITE_BUSY',
    'SQLITE_LOCKED',
    'SQLITE_CORRUPT',
]);
// Exact catalog matches retain the original message. Arbitrary free text is
// never safe just because today's server happens to return a fixed 500 body.
const messages = new Set([
    'Maximum call stack size exceeded',
    'Cannot convert undefined or null to object',
    'Invalid array length',
    'Invalid time value',
    'fetch failed',
    'Unexpected end of JSON input',
    'Invalid GitHub repository URL',
    'Invalid branch name',
    'Not a regular file',
    'Invalid state directory',
    'Diagnostics closed',
]);
const summaries = new Set([
    ...messages,
    'Invalid JSON input',
    'Cannot access a property of null or undefined',
    'Error details omitted: unrecognized message',
]);
const positive = (n) => Number.isSafeInteger(n) && n > 0 && n <= 10000000;
const safeFrame = (frame) =>
    modules.has(frame?.filename) &&
    positive(frame.lineno) &&
    positive(frame.colno)
        ? {
              filename: frame.filename,
              lineno: frame.lineno,
              colno: frame.colno,
              in_app: true,
          }
        : null;

function appFrames(stack) {
    if (typeof stack !== 'string') return [];
    const frames = [];
    for (const line of stack.slice(0, 32000).split('\n').slice(1, 51)) {
        // V8 frame locations only; do not interpret Error.message as a frame.
        const match =
            /^\s+at (?:[^\n]* \()?((?:file:\/\/\/|\/)[^\n]*):(\d+):(\d+)\)?$/.exec(
                line
            );
        if (!match) continue;
        let file;
        try {
            file = match[1].startsWith('file:')
                ? fileURLToPath(match[1])
                : match[1];
        } catch {
            continue;
        }
        const filename = path.relative(root, file).split(path.sep).join('/');
        const frame = safeFrame({
            filename,
            lineno: Number(match[2]),
            colno: Number(match[3]),
        });
        if (frame) frames.push(frame);
        if (frames.length === 10) break;
    }
    return frames.reverse(); // Sentry orders frames oldest -> newest.
}

function message(error) {
    if (messages.has(error.message)) return error.message;
    if (
        error.name === 'SyntaxError' &&
        /^(?:Unexpected token|Expected property name|Expected ','|Unterminated string|Unexpected non-whitespace)/.test(
            error.message ?? ''
        )
    )
        return 'Invalid JSON input';
    if (
        error.name === 'TypeError' &&
        /^Cannot (?:read|set) propert(?:y|ies) of (?:null|undefined)/.test(
            error.message ?? ''
        )
    )
        return 'Cannot access a property of null or undefined';
    return 'Error details omitted: unrecognized message';
}

// Receipts cross a process boundary and may be edited on disk. Revalidate every
// field even when it was already sanitized by a child process.
export function diagnosticExceptions(input = {}) {
    if (input.error instanceof Error) {
        const values = [];
        const seen = new Set();
        let error = input.error;
        while (
            error instanceof Error &&
            values.length < 3 &&
            !seen.has(error)
        ) {
            seen.add(error);
            const frames = appFrames(error.stack);
            values.push({
                type: types.has(error.name) ? error.name : 'Error',
                value: message(error),
                ...(frames.length ? { stacktrace: { frames } } : {}),
            });
            error = error.cause;
        }
        return values.reverse();
    }
    if (!Array.isArray(input.exceptions)) return [];
    return input.exceptions.slice(0, 3).map((error) => {
        const frames = Array.isArray(error?.stacktrace?.frames)
            ? error.stacktrace.frames.slice(-10).map(safeFrame).filter(Boolean)
            : [];
        return {
            type: types.has(error?.type) ? error.type : 'Error',
            value: summaries.has(error?.value)
                ? error.value
                : 'Error details omitted: unrecognized message',
            ...(frames.length ? { stacktrace: { frames } } : {}),
        };
    });
}

export function diagnosticErrorContext(input = {}) {
    const code =
        input.error instanceof Error ? input.error.code : input.systemCode;
    return {
        ...(systemCodes.has(code) ? { systemCode: code } : {}),
        ...(Number.isInteger(input.httpStatus) &&
        input.httpStatus >= 100 &&
        input.httpStatus <= 599
            ? { httpStatus: input.httpStatus }
            : {}),
    };
}
