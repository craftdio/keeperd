import { apiConnections, generateAPIJSON, listAPIModels } from './ai-api.mjs';
import { createCLIConnections } from './ai-cli.mjs';
import { DomainLayoutError } from './ai-errors.mjs';

export function createAIConnections({
    credentials,
    fetchImpl,
    cli = createCLIConnections(),
    discoverCLI = (enabled) => cli.discover(enabled),
    runCLI = (selection, task) => cli.execute(selection, task),
}) {
    let cached;
    let pending;
    const accessFailures = new Map();
    const applyAccessFailures = (entries) => {
        for (const entry of entries) {
            const failure = accessFailures.get(entry.id);
            if (failure) Object.assign(entry, failure);
        }
        return entries;
    };
    async function list(refresh = false) {
        if (!refresh && cached && Date.now() - cached.time < 30000)
            return applyAccessFailures(cached.value);
        if (pending) {
            const value = await pending;
            return refresh ? list(true) : value;
        }
        if (refresh) accessFailures.clear();
        pending = (async () => {
            const config = await credentials();
            const keys = { OPENAI_API_KEY: config.apiKey, ...config.keys };
            const apiPromise = Promise.all(
                Object.entries(apiConnections).map(async ([id, descriptor]) => {
                    const base = {
                        id,
                        label: descriptor.label,
                        kind: 'api',
                        variable: descriptor.variable,
                        models: [],
                        status: 'not_configured',
                        source: 'provider',
                    };
                    if (!keys[descriptor.variable]) return base;
                    try {
                        const models = await listAPIModels(
                            id,
                            keys[descriptor.variable],
                            { fetchImpl }
                        );
                        return { ...base, status: 'ready', models };
                    } catch (error) {
                        return {
                            ...base,
                            status:
                                error.code === 'AI_LAYOUT_ACCESS_DENIED'
                                    ? 'auth_required'
                                    : 'error',
                            error: error.code ?? 'AI_LAYOUT_UNAVAILABLE',
                        };
                    }
                })
            );
            const [api, cliEntries] = await Promise.all([
                apiPromise,
                discoverCLI(config.cliEnabled !== false),
            ]);
            const value = [...api, ...cliEntries];
            applyAccessFailures(value);
            cached = { value, time: Date.now() };
            return value;
        })();
        try {
            return await pending;
        } finally {
            pending = undefined;
        }
    }
    async function resolve(selection) {
        const entry = (await list()).find(
            (item) => item.id === selection.connection
        );
        if (
            !entry ||
            ['not_configured', 'not_installed', 'disabled'].includes(
                entry.status
            )
        )
            throw new DomainLayoutError(
                503,
                'AI_LAYOUT_KEY_REQUIRED',
                'Connect the selected AI provider.'
            );
        if (entry.status === 'auth_required')
            throw new DomainLayoutError(
                401,
                'AI_LAYOUT_ACCESS_DENIED',
                'Sign in to the selected AI connection.'
            );
        if (entry.status === 'unsupported')
            throw new DomainLayoutError(
                503,
                'AI_LAYOUT_CLI_UNSUPPORTED',
                'Update the CLI to a supported version.'
            );
        if (entry.status === 'account_restricted')
            throw new DomainLayoutError(
                403,
                'AI_LAYOUT_ACCOUNT_RESTRICTED',
                'This account cannot use the selected connection.'
            );
        if (entry.status === 'error')
            throw new DomainLayoutError(
                503,
                entry.error ?? 'AI_LAYOUT_UNAVAILABLE',
                'Refresh the AI connection.'
            );
        const model = entry.models.find((item) => item.id === selection.model);
        if (!model)
            throw new DomainLayoutError(
                400,
                'AI_LAYOUT_MODEL_UNAVAILABLE',
                'Choose a model from the selected connection.'
            );
        if (entry.kind === 'cli') return { entry, model };
        const config = await credentials();
        const key =
            config.keys?.[entry.variable] ||
            (entry.id === 'openai-api' ? config.apiKey : '');
        if (!key)
            throw new DomainLayoutError(
                503,
                'AI_LAYOUT_KEY_REQUIRED',
                'Configure the selected API key.'
            );
        return { entry, model, key };
    }
    async function assertAvailable(selection) {
        await resolve(selection);
    }
    async function execute(selection, task) {
        const { entry, model, key } = await resolve(selection);
        try {
            if (entry.kind === 'cli') return await runCLI(selection, task);
            return await generateAPIJSON({
                ...task,
                ...selection,
                maxOutputTokens: Math.min(
                    task.maxOutputTokens,
                    model.maxOutputTokens ??
                        (entry.id === 'anthropic-api' ? 8192 : 96000)
                ),
                key,
                fetchImpl,
            });
        } catch (error) {
            // Model discovery can succeed before inference access is known.
            // Disable the failed connection in the next metadata response.
            if (
                [
                    'AI_LAYOUT_ACCESS_DENIED',
                    'AI_LAYOUT_ACCOUNT_RESTRICTED',
                ].includes(error.code)
            ) {
                entry.status =
                    error.code === 'AI_LAYOUT_ACCOUNT_RESTRICTED'
                        ? 'account_restricted'
                        : 'auth_required';
                entry.error = error.code;
                entry.models = [];
                accessFailures.set(entry.id, {
                    status: entry.status,
                    error: entry.error,
                    models: [],
                });
            }
            throw error;
        }
    }
    return { list, execute, assertAvailable };
}
