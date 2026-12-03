import { describe, expect, it } from 'vitest';
import {
    canUseSelection,
    automaticCLISelection,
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
    it('uses an available CLI by default without selecting discovered API keys', () => {
        const connections = [
            connected('openai-api', ['gpt-6.1-sol', 'gpt-6-luna']),
            connected('codex-cli', ['gpt-6.1-sol', 'gpt-6-luna']),
        ];
        expect(automaticCLISelection(connections)).toEqual({
            connection: 'codex-cli',
            model: 'gpt-6-luna',
        });
        expect(automaticCLISelection(connections, false)).toEqual({
            connection: 'codex-cli',
            model: 'gpt-6.1-sol',
        });
        expect(automaticCLISelection([connections[0]])).toBeUndefined();
        expect(initialSelection(connections)?.model).toBe('gpt-6.1-sol');
    });
    it('skips unavailable CLIs and supports company defaults when Luna is absent', () => {
        const unavailable = {
            ...connected('codex-cli', ['gpt-6-luna']),
            status: 'auth_required' as const,
        };
        const claude = connected('claude-cli', ['sonnet', 'haiku']);
        expect(automaticCLISelection([unavailable, claude])).toEqual({
            connection: 'claude-cli',
            model: 'haiku',
        });
        expect(
            automaticCLISelection([connected('agy-cli', ['default'])])
        ).toEqual({ connection: 'agy-cli', model: 'default' });
        expect(
            selectionLabel([claude], {
                connection: 'claude-cli',
                model: 'haiku',
            })
        ).toBe('claude-cli · haiku');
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
