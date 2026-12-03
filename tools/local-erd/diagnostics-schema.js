// Values, not arbitrary messages, form the diagnostic boundary for every caller.
const components = new Set(['cli', 'sync', 'server', 'browser', 'diagnostics']);
const operations = new Set(['init', 'start', 'sync', 'render', 'diagnostics']);
const stages = new Set([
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
    'report',
]);
const engines = new Set([
    'postgresql',
    'mysql',
    'mariadb',
    'sqlite',
    'sql_server',
    'cockroachdb',
    'oracle',
    'clickhouse',
]);
const codes = new Set([
    'UNEXPECTED_ERROR',
    'CLI_START_FAILED',
    'INIT_FAILED',
    'PROCESS_SIGNAL',
    'SERVER_START_FAILED',
    'SERVER_REQUEST_FAILED',
    'SYNC_PROCESS_FAILED',
    'SYNC_FAILED',
    'SCHEMA_REPLAY_FAILED',
    'SCHEMA_REPLAY_TIMEOUT',
    'SCHEMA_RUNNER_AUTH_REQUIRED',
    'SCHEMA_RUNNER_UNSUPPORTED',
    'SCHEMA_CHECKSUM_MISMATCH',
    'SCHEMA_DEPENDENCY_MISSING',
    'SCHEMA_INTROSPECTION_FAILED',
    'SCHEMA_SOURCE_MISSING',
    'SCHEMA_CONFIGURATION_INVALID',
    'SCHEMA_CONFIGURATION_UNSUPPORTED',
    'SCHEMA_CONFIGURATION_AMBIGUOUS',
    'SCHEMA_CONFIGURATION_MISSING',
    'SCHEMA_METADATA_UNSUPPORTED',
    'SCHEMA_METHOD_UNSUPPORTED',
    'SCHEMA_SOURCE_NOT_FOUND',
    'SCHEMA_UNSAFE_PATH',
    'SCHEMA_VERSION_UNSUPPORTED',
    'SCHEMA_SELECTION_REQUIRED',
    'SCHEMA_SELECTION_INVALID',
    'SCHEMA_SELECTION_STALE',
    'DATABASE_TYPE_INVALID',
    'DATABASE_SELECTION_REQUIRED',
    'DATABASE_TYPE_MISMATCH',
    'DATABASE_NETWORK_UNAVAILABLE',
    'DATABASE_START_FAILED',
    'DATABASE_CLEANUP_FAILED',
    'DATABASE_LICENSE_REQUIRED',
    'DATABASE_NETWORK_INVALID',
    'DATABASE_PLATFORM_UNSUPPORTED',
    'SCHEMA_RUNNER_UNAVAILABLE',
    'DOCKER_UNAVAILABLE',
    'DOCKER_NOT_RUNNING',
    'GITHUB_CLI_MISSING',
    'GITHUB_AUTH_REJECTED',
    'GITHUB_RESOURCE_NOT_FOUND',
    'GITHUB_AUTH_REQUIRED',
    'GITHUB_PERMISSION_DENIED',
    'GITHUB_NETWORK_ERROR',
    'GITHUB_NETWORK_FAILED',
    'GIT_BRANCH_NOT_FOUND',
    'GIT_OPERATION_FAILED',
    'KEEPERD_ALREADY_RUNNING',
    'LOCAL_REQUEST_FAILED',
    'WORKSPACE_FAILED',
    'BROWSER_ERROR',
    'BROWSER_REJECTION',
    'DIAGNOSTICS_TEST',
]);
const expected = new Set([
    'SCHEMA_SELECTION_REQUIRED',
    'SCHEMA_SELECTION_INVALID',
    'DATABASE_TYPE_INVALID',
    'DATABASE_SELECTION_REQUIRED',
    'DATABASE_TYPE_MISMATCH',
    'KEEPERD_ALREADY_RUNNING',
    'GITHUB_AUTH_REQUIRED',
    'SCHEMA_SELECTION_STALE',
    'DATABASE_LICENSE_REQUIRED',
    'DATABASE_PLATFORM_UNSUPPORTED',
]);
const errorTypes = new Set([
    'Error',
    'TypeError',
    'RangeError',
    'ReferenceError',
    'SyntaxError',
    'AbortError',
    'ChunkLoadError',
    'AggregateError',
    'LocalSourceError',
    'SchemaReplayError',
    'SyncEnvironmentError',
    'StateLockError',
]);
const pick = (set, value, fallback) => (set.has(value) ? value : fallback);
const duration = (value) =>
    Number.isFinite(value)
        ? Math.min(86400000, Math.max(0, Math.round(value / 100) * 100))
        : undefined;

export function diagnosticContext(input = {}) {
    return {
        component: pick(components, input.component, 'cli'),
        operation: pick(operations, input.operation, 'sync'),
        stage: pick(stages, input.stage, 'validate'),
        ...(engines.has(input.database) ? { database: input.database } : {}),
        ...(duration(input.elapsedMs) !== undefined
            ? { elapsedMs: duration(input.elapsedMs) }
            : {}),
    };
}

export function diagnosticFailure(input = {}) {
    return {
        ...diagnosticContext(input),
        code: pick(codes, input.code, 'UNEXPECTED_ERROR'),
        errorType: pick(errorTypes, input.errorType, 'Error'),
    };
}

export const isExpectedDiagnostic = (event) => expected.has(event.code);
