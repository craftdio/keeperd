import { generateAPIJSON } from './ai-api.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import {
    consumeProviderStream,
    redactExecution,
    publicOutput,
} from './ai-execution.mjs';
import {
    classifyDomains,
    createDomainLayoutApi,
    validateDomainInput,
} from './domain-layout.mjs';
const sse = (events) =>
    new Response(
        new ReadableStream({
            start(c) {
                const bytes = new TextEncoder().encode(
                    events
                        .map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`)
                        .join('')
                );
                for (let i = 0; i < bytes.length; i += 7)
                    c.enqueue(bytes.slice(i, i + 7));
                c.close();
            },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } }
    );
const tables = [
    { id: 'a', name: 'orders', fields: [{ id: 'id', name: 'id' }] },
];
const input = { tables, relationships: [] };
const result = {
    domains: [{ id: 'orders', name: 'Orders' }],
    assignments: [
        {
            tableId: 'a',
            domainId: 'orders',
            role: 'core',
            confidence: 'high',
            reason: 'Order lifecycle',
            layoutRole: 'root',
            anchorTableId: null,
        },
    ],
};

test('all provider streams preserve fragmented Unicode public JSON while omitting reasoning', async () => {
    const events = [];
    const openai = await consumeProviderStream(
        sse([
            { type: 'response.created', response: { model: 'actual-model' } },
            { type: 'response.reasoning.delta', delta: 'PRIVATE_THINKING' },
            { type: 'response.output_text.delta', delta: '{"text":"학교"}' },
            { type: 'response.completed', response: { status: 'completed' } },
        ]),
        'openai-api',
        (e) => events.push(e)
    );
    assert.equal(openai.status, 'completed');
    assert.equal(openai.output[0].content[0].text, '{"text":"학교"}');
    assert(!JSON.stringify(events).includes('PRIVATE_THINKING'));
    assert(events.some((e) => e.model === 'actual-model'));
    const anthropic = await consumeProviderStream(
        sse([
            {
                type: 'content_block_start',
                content_block: { type: 'thinking' },
            },
            {
                type: 'content_block_delta',
                delta: { type: 'thinking_delta', thinking: 'PRIVATE_THINKING' },
            },
            { type: 'content_block_start', content_block: { type: 'text' } },
            {
                type: 'content_block_delta',
                delta: { type: 'text_delta', text: '{"ok":true}' },
            },
            { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
        ]),
        'anthropic-api',
        (e) => events.push(e)
    );
    assert.equal(anthropic.content[0].text, '{"ok":true}');
    assert.equal(anthropic.stop_reason, 'end_turn');
    assert(!JSON.stringify(events).includes('PRIVATE_THINKING'));
    const gemini = await consumeProviderStream(
        sse([
            {
                candidates: [
                    {
                        content: {
                            parts: [
                                { thought: true, text: 'PRIVATE_THINKING' },
                                { text: '{"ok":true}' },
                            ],
                        },
                        finishReason: 'STOP',
                    },
                ],
            },
        ]),
        'gemini-api',
        (e) => events.push(e)
    );
    assert.equal(gemini.candidates[0].content.parts[0].text, '{"ok":true}');
    assert(!JSON.stringify(events).includes('PRIVATE_THINKING'));
});
test('stream logs redact secrets split across chunks and stop at a bounded size', () => {
    const secret = 'custom-secret-123456789';
    const events = [];
    const emit = publicOutput((e) => events.push(e), [secret], 1000);
    emit('x'.repeat(507) + secret.slice(0, 8));
    emit(
        secret.slice(8) + ' y ' + 'sk-proj-Abcdefghijklmnop' + ' z'.repeat(1000)
    );
    emit('', true);
    const output = events
        .filter((e) => e.kind === 'output')
        .map((e) => e.text)
        .join('');
    assert(!output.includes(secret));
    assert(!output.includes('sk-proj-Abcdefghijklmnop'));
    assert(output.includes('[REDACTED]'));
    assert(output.length <= 1000);
    assert.equal(events.filter((e) => e.kind === 'notice').length, 1);
    assert.equal(
        redactExecution(`Bearer some-private-token`, []),
        '[REDACTED]'
    );
});
test('refinement carries every previous assignment without redundant evidence and rejects omissions before inference', async () => {
    const refinement = {
        sessionId: 'work-1',
        instructions: ['Separate the order lifecycle'],
        previousResult: result,
    };
    const events = [];
    let seen;
    const output = await classifyDomains(
        { ...input, refinement },
        {
            apiKey: 'fake',
            onExecution: (e) => events.push(e),
            execute: async (_selection, task) => {
                seen = task.input;
                task.onProgress({ kind: 'output', text: 'public' });
                return result;
            },
        }
    );
    assert.equal(output.assignments.length, 1);
    const compact = structuredClone(refinement);
    for (const assignment of compact.previousResult.assignments) {
        delete assignment.reason;
        delete assignment.confidence;
    }
    assert.deepEqual(seen.refinement_request, compact);
    assert.equal(seen.schema_data.refinement, undefined);
    assert(events.some((e) => e.kind === 'request'));
    assert(events.some((e) => e.stage === 'validation'));
    assert.throws(() =>
        validateDomainInput({
            ...input,
            refinement: {
                ...refinement,
                previousResult: { ...result, assignments: [] },
            },
        })
    );
    assert.throws(() =>
        validateDomainInput({
            ...input,
            refinement: {
                ...refinement,
                instructions: ['adjust', null],
            },
        })
    );
});
test('HTTP stream publishes short public messages immediately, redacts keys and aborts disconnects', async () => {
    const key = 'sk-proj-TESTSECRET123456789';
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    let aborted;
    const handler = createDomainLayoutApi({
        root: '/unused',
        credentials: async () => ({
            apiKey: key,
            keys: { OPENAI_API_KEY: key },
            model: 'gpt-6.1-sol',
        }),
        connections: {
            list: async () => [],
            assertAvailable: async () => {},
            execute: async (_selection, task) => {
                aborted = task.signal;
                task.onProgress({
                    kind: 'message',
                    text: 'visible progress ' + key,
                });
                await gate;
                return result;
            },
        },
    });
    const server = createServer(handler);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}`;
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'X-Local-ERD': 'ai-layout',
                'Content-Type': 'application/json',
                Accept: 'text/event-stream',
            },
            body: JSON.stringify({
                ...input,
                connection: 'openai-api',
                model: 'gpt-6.1-sol',
            }),
        });
        assert.equal(response.status, 200);
        const reader = response.body.getReader();
        let text = '';
        while (!text.includes('"kind":"message"')) {
            const chunk = await reader.read();
            text += new TextDecoder().decode(chunk.value);
        }
        assert(text.includes('"kind":"request"'));
        assert(text.includes('"stage":"classification"'));
        assert(text.includes('visible'));
        assert(!text.includes(key));
        assert(!text.includes('"kind":"result"'));
        await reader.cancel();
        await new Promise((resolve) => setTimeout(resolve, 40));
        assert.equal(aborted.aborted, true);
        release();
    } finally {
        release();
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    }
});

test('retains the actual resolved CLI model through later progress events instead of reverting to its alias', async () => {
    const events = [];
    await classifyDomains(
        { ...input, connection: 'claude-cli', model: 'default' },
        {
            onExecution: (event) => events.push(event),
            execute: async (_selection, task) => {
                task.onProgress({
                    kind: 'process',
                    event: 'initialized',
                    model: 'resolved-claude-model',
                });
                task.onProgress({
                    kind: 'message',
                    text: 'Checking business boundaries',
                });
                task.onProgress({ kind: 'process', event: 'completed' });
                return result;
            },
        }
    );
    const initialized = events.findIndex((e) => e.event === 'initialized');
    assert(initialized >= 0);
    assert(
        events
            .slice(initialized)
            .filter((e) => e.model)
            .every((e) => e.model === 'resolved-claude-model')
    );
});

test('a malformed provider stream cancels the upstream reader', async () => {
    let cancelled = false;
    const response = new Response(
        new ReadableStream({
            start(c) {
                c.enqueue(new TextEncoder().encode('data: bad JSON\n\n'));
            },
            cancel() {
                cancelled = true;
            },
        })
    );
    await assert.rejects(
        consumeProviderStream(response, 'openai-api', () => {})
    );
    assert.equal(cancelled, true);
});

test('SSE framing overhead above 4 MiB does not truncate a small valid answer', async () => {
    const encoder = new TextEncoder(),
        padding = encoder.encode(
            `data: ${JSON.stringify({ type: 'metadata', padding: 'x'.repeat(1024) })}\n\n`
        );
    let count = 0;
    const response = new Response(
        new ReadableStream({
            pull(c) {
                if (count++ < 4200) c.enqueue(padding);
                else {
                    c.enqueue(
                        encoder.encode(
                            'data: {"type":"response.output_text.delta","delta":"{}"}\n\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n'
                        )
                    );
                    c.close();
                }
            },
        })
    );
    const result = await consumeProviderStream(
        response,
        'openai-api',
        () => {}
    );
    assert.equal(result.status, 'completed');
    assert.equal(result.output[0].content[0].text, '{}');
});

test('an aborted provider body keeps the actionable unavailable code', async () => {
    const controller = new AbortController();
    await assert.rejects(
        generateAPIJSON({
            connection: 'openai-api',
            model: 'gpt-6.1-sol',
            key: 'synthetic',
            system: 'JSON only',
            input: {},
            schema: {
                type: 'object',
                properties: {},
                required: [],
                additionalProperties: false,
            },
            maxOutputTokens: 100,
            onProgress: () => {},
            signal: controller.signal,
            fetchImpl: async (_url, options) =>
                new Response(
                    new ReadableStream({
                        start(c) {
                            options.signal.addEventListener(
                                'abort',
                                () => c.error(new Error('aborted')),
                                { once: true }
                            );
                            setTimeout(() => controller.abort(), 5);
                        },
                    }),
                    { headers: { 'Content-Type': 'text/event-stream' } }
                ),
        }),
        { code: 'AI_LAYOUT_UNAVAILABLE' }
    );
});

test('Gemini repeats modelVersion without displacing the sent prompt in logs', async () => {
    const events = [];
    await consumeProviderStream(
        sse(
            Array.from({ length: 600 }, (_, i) => ({
                modelVersion: 'gemini-test',
                candidates: [
                    {
                        content: { parts: [{ text: i === 0 ? '{}' : '' }] },
                        ...(i === 599 ? { finishReason: 'STOP' } : {}),
                    },
                ],
            }))
        ),
        'gemini-api',
        (e) => events.push(e)
    );
    assert.equal(events.filter((e) => e.kind === 'provider').length, 1);
    assert.equal(events.filter((e) => e.kind === 'output').length, 600);
});
