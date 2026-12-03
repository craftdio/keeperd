import { describe, expect, it } from 'vitest';
import {
    canUseSelection,
    contextSelection,
    initialSelection,
    readAIConnections,
    selectionFromValue,
    selectionLabel,
    selectionValue,
} from './ai-connections';
import type { AIConnection } from './ai-connections';

const connected = (id: AIConnection['id'], ids: string[]): AIConnection => ({
    id,
    kind: id.endsWith('api') ? 'api' : 'cli',
    label: id,
    source: 'provider',
    status: 'ready',
    models: ids.map((model) => ({ id: model, name: model })),
});
describe('AI connection selection', () => {
    it('uses real 6 Luna for context and labels the Decisions API only for context checks', () => {
        const connections = [
            connected('openai-api', ['gpt-6-luna', 'gpt-6.1-sol']),
            connected('codex-cli', ['gpt-6-luna']),
        ];
        const chosen = contextSelection(connections, {
            connection: 'codex-cli',
            model: 'gpt-6-luna',
        });
        expect(chosen).toEqual({
            connection: 'openai-api',
            model: 'gpt-6-luna',
        });
        expect(selectionLabel(connections, chosen, true)).toContain(
            'Decisions API'
        );
        expect(selectionLabel(connections, chosen)).not.toContain(
            'Decisions API'
        );
        expect(initialSelection(connections)?.model).toBe('gpt-6.1-sol');
    });
    it('uses Codex Luna without an API connection, then the selected company’s lightweight model', () => {
        const primary = {
            connection: 'gemini-api' as const,
            model: 'gemini-pro',
        };
        expect(
            contextSelection([connected('codex-cli', ['gpt-6-luna'])], primary)
        ).toEqual({ connection: 'codex-cli', model: 'gpt-6-luna' });
        expect(
            contextSelection(
                [connected('gemini-api', ['gemini-pro', 'gemini-flash'])],
                primary
            )
        ).toEqual({ connection: 'gemini-api', model: 'gemini-flash' });
        expect(
            contextSelection(
                [connected('anthropic-api', ['claude-sonnet', 'claude-haiku'])],
                { connection: 'anthropic-api', model: 'claude-sonnet' }
            ).model
        ).toBe('claude-haiku');
    });
    it('does not treat missing or disconnected saved models as available and preserves provider identity', () => {
        const selection = {
            connection: 'gemini-api' as const,
            model: 'model:version',
        };
        expect(selectionFromValue(selectionValue(selection))).toEqual(
            selection
        );
        const entry = connected('gemini-api', [selection.model]);
        expect(canUseSelection([entry], selection)).toBe(true);
        expect(
            canUseSelection([{ ...entry, status: 'auth_required' }], selection)
        ).toBe(false);
        expect(
            canUseSelection([entry], { ...selection, model: 'removed-model' })
        ).toBe(false);
    });
    it('validates metadata and supports older servers without making a model request', () => {
        expect(
            readAIConnections({ configured: true })[0].models.map(
                (model) => model.id
            )
        ).toContain('gpt-6-luna');
        for (const id of ['arbitrary-executable', 'gemini-cli']) {
            expect(() =>
                readAIConnections({
                    configured: true,
                    connections: [{ ...connected('agy-cli', ['default']), id }],
                })
            ).toThrow();
        }
    });
});
