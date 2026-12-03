import { z } from 'zod';
import { domainModels } from './domain/domain-model';

export const aiConnectionIds = [
    'openai-api',
    'anthropic-api',
    'gemini-api',
    'codex-cli',
    'claude-cli',
    'agy-cli',
] as const;
export type AIConnectionId = (typeof aiConnectionIds)[number];
export interface AISelection {
    connection: AIConnectionId;
    model: string;
}
const catalogSchema = z.array(
    z.object({
        id: z.enum(aiConnectionIds),
        label: z.string().max(100),
        kind: z.enum(['api', 'cli']),
        status: z.enum([
            'ready',
            'detected',
            'not_configured',
            'not_installed',
            'auth_required',
            'account_restricted',
            'unsupported',
            'disabled',
            'error',
        ]),
        source: z.enum(['provider', 'cli_default', 'cli_aliases']),
        variable: z.string().optional(),
        command: z.string().optional(),
        models: z.array(
            z.object({
                id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/),
                name: z.string().max(150),
            })
        ),
    })
);
export type AIConnection = z.infer<typeof catalogSchema>[number];
export function readAIConnections(config: {
    configured: boolean;
    connections?: unknown;
}): AIConnection[] {
    // Compatibility with an older local server during a rolling local upgrade.
    if (config.connections === undefined)
        return [
            {
                id: 'openai-api',
                label: 'OpenAI API',
                kind: 'api',
                status: config.configured ? 'ready' : 'not_configured',
                source: 'provider',
                variable: 'OPENAI_API_KEY',
                models: domainModels.map((id) => ({ id, name: id })),
            },
        ];
    return catalogSchema.parse(config.connections);
}
export function canUseSelection(
    connections: AIConnection[],
    selection: AISelection
) {
    return connections.some(
        (connection) =>
            connection.id === selection.connection &&
            ['ready', 'detected'].includes(connection.status) &&
            connection.models.some((model) => model.id === selection.model)
    );
}
export function lightSelection(
    connections: AIConnection[],
    connection: AIConnectionId
): AISelection | undefined {
    const entry = connections.find(
        (item) =>
            item.id === connection &&
            ['ready', 'detected'].includes(item.status)
    );
    const model =
        entry?.models.find((item) => item.id === 'gpt-6-luna') ??
        entry?.models.find((item) => /haiku|flash|luna/i.test(item.id)) ??
        entry?.models.find((item) => item.id === 'default');
    return model ? { connection, model: model.id } : undefined;
}
export function initialSelection(
    connections: AIConnection[]
): AISelection | undefined {
    for (const connection of ['openai-api', 'codex-cli'] as const) {
        const selection = { connection, model: 'gpt-6.1-sol' };
        if (canUseSelection(connections, selection)) return selection;
    }
    for (const connection of connections) {
        const suggested = lightSelection(connections, connection.id);
        if (suggested) return suggested;
    }
}
// Implicit automation uses an installed CLI account, never an API key merely
// discovered on this computer. Explicit saved repository choices take priority.
export function automaticCLISelection(
    connections: AIConnection[],
    lightweight = true
): AISelection | undefined {
    const clis = connections.filter((entry) => entry.kind === 'cli');
    if (lightweight) {
        for (const id of ['codex-cli', 'claude-cli', 'agy-cli'] as const) {
            const choice = lightSelection(clis, id);
            if (choice) return choice;
        }
    }
    return (
        initialSelection(clis) ??
        clis
            .flatMap((entry) =>
                entry.models.map((model) => ({
                    connection: entry.id,
                    model: model.id,
                }))
            )
            .find((choice) => canUseSelection(clis, choice))
    );
}
export const selectionValue = ({ connection, model }: AISelection) =>
    connection === 'openai-api' ? model : `${connection}::${model}`;
export function selectionFromValue(value: string): AISelection {
    const index = value.indexOf('::');
    return index < 0
        ? { connection: 'openai-api', model: value }
        : {
              connection: value.slice(0, index) as AIConnectionId,
              model: value.slice(index + 2),
          };
}
export function selectionLabel(
    connections: AIConnection[],
    selection: AISelection
) {
    const entry = connections.find((item) => item.id === selection.connection);
    const model = entry?.models.find((item) => item.id === selection.model);
    return `${entry?.label ?? selection.connection} · ${model?.name ?? selection.model}`;
}
