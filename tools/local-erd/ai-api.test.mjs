import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateAPIJSON, listAPIModels } from './ai-api.mjs';
import { createAIConnections } from './ai-connections.mjs';
import { classifyDomains } from './domain-layout.mjs';
import { DomainLayoutError } from './ai-errors.mjs';

test('model discovery reads all provider pages without putting credentials in URLs', async () => {
    let requests = 0;
    const models = await listAPIModels('anthropic-api', 'synthetic-secret', {
        fetchImpl: async (url, options) => {
            requests++;
            assert.doesNotMatch(url, /synthetic-secret/);
            assert.equal(options.redirect, 'error');
            if (requests === 1)
                return Response.json({
                    data: [{ id: 'claude-sonnet', display_name: 'Sonnet' }],
                    has_more: true,
                    last_id: 'claude-sonnet',
                });
            assert.equal(
                new URL(url).searchParams.get('after_id'),
                'claude-sonnet'
            );
            return Response.json({
                data: [{ id: 'claude-haiku', display_name: 'Haiku' }],
                has_more: false,
            });
        },
    });
    assert.deepEqual(
        models.map((model) => model.id),
        ['claude-sonnet', 'claude-haiku']
    );
    assert.equal(requests, 2);
});

test('an OpenAI API key routes Luna context checks to native Decisions even when classification uses Gemini', async () => {
    let checks = 0;
    let generations = 0;
    const result = await classifyDomains(
        {
            connection: 'gemini-api',
            model: 'gemini-flash',
            contextCheck: { connection: 'openai-api', model: 'gpt-6-luna' },
            guidance: 'Schools own education records',
            tables: [{ id: 'school', name: 'school', fields: [] }],
            relationships: [],
        },
        {
            keys: { OPENAI_API_KEY: 'synthetic-openai-secret' },
            fetchImpl: async (url, options) => {
                checks++;
                assert.equal(url, 'https://api.openai.com/v1/decisions');
                const body = JSON.parse(options.body);
                assert.equal(body.model, 'gpt-6-luna');
                assert.equal(body.questions[0].type, 'predicate');
                assert.doesNotMatch(options.body, /synthetic-openai-secret/);
                return Response.json({
                    answers: [
                        {
                            type: 'predicate',
                            name: 'business_guidance_relevant',
                            probability: 0.95,
                        },
                    ],
                });
            },
            execute: async (selection) => {
                generations++;
                assert.deepEqual(selection, {
                    connection: 'gemini-api',
                    model: 'gemini-flash',
                });
                return {
                    domains: [{ id: 'school', name: 'School' }],
                    assignments: [
                        {
                            tableId: 'school',
                            domainId: 'school',
                            role: 'core',
                            confidence: 'high',
                            reason: 'School lifecycle',
                        },
                    ],
                };
            },
        }
    );
    assert.equal(result.guidanceStatus, 'applied');
    assert.equal(checks, 1);
    assert.equal(generations, 1);
});

test('a CLI login never substitutes for a missing API key on an explicitly selected Decisions route', async () => {
    await assert.rejects(
        classifyDomains(
            {
                connection: 'codex-cli',
                model: 'gpt-6-luna',
                contextCheck: { connection: 'openai-api', model: 'gpt-6-luna' },
                guidance: 'School context',
                tables: [{ id: 'school', name: 'school', fields: [] }],
                relationships: [],
            },
            {
                execute: async () => {
                    throw new Error('must not run');
                },
            }
        ),
        { code: 'AI_LAYOUT_KEY_REQUIRED' }
    );
});

test('API adapters keep keys in headers and normalize complete structured responses', async () => {
    const schema = {
        type: 'object',
        properties: { value: { type: 'string' } },
        required: ['value'],
        additionalProperties: false,
    };
    for (const connection of ['openai-api', 'anthropic-api', 'gemini-api']) {
        const value = await generateAPIJSON({
            connection,
            key: 'synthetic-secret',
            model: 'model-1',
            schema,
            system: 'Classify',
            input: { table: 'school' },
            fetchImpl: async (url, options) => {
                assert.doesNotMatch(url + options.body, /synthetic-secret/);
                assert.ok(
                    Object.values(options.headers).includes(
                        connection === 'openai-api'
                            ? 'Bearer synthetic-secret'
                            : 'synthetic-secret'
                    )
                );
                const body = JSON.parse(options.body);
                if (connection === 'openai-api') {
                    assert.deepEqual(body.text.format.schema, schema);
                    return Response.json({
                        status: 'completed',
                        output: [
                            {
                                type: 'message',
                                content: [
                                    {
                                        type: 'output_text',
                                        text: '{"value":"school"}',
                                    },
                                ],
                            },
                        ],
                    });
                }
                if (connection === 'anthropic-api') {
                    assert.deepEqual(body.output_config.format.schema, schema);
                    return Response.json({
                        stop_reason: 'end_turn',
                        content: [{ type: 'text', text: '{"value":"school"}' }],
                    });
                }
                assert.deepEqual(
                    body.generationConfig.responseJsonSchema,
                    schema
                );
                return Response.json({
                    candidates: [
                        {
                            finishReason: 'STOP',
                            content: {
                                parts: [
                                    { thought: true, text: 'not the answer' },
                                    { text: '{"value":"school"}' },
                                ],
                            },
                        },
                    ],
                });
            },
        });
        assert.deepEqual(value, { value: 'school' });
    }
});

test('discovery filters non-generation models and publishes only safe metadata', async () => {
    const registry = createAIConnections({
        discoverCLI: async () => [],
        credentials: async () => ({
            keys: { GEMINI_API_KEY: 'synthetic-secret' },
        }),
        fetchImpl: async () =>
            Response.json({
                models: [
                    {
                        name: 'models/gemini-fast',
                        displayName: 'Fast',
                        supportedGenerationMethods: ['generateContent'],
                        outputTokenLimit: 8192,
                        secret: 'never expose',
                    },
                    {
                        name: 'models/embedding',
                        supportedGenerationMethods: ['embedContent'],
                    },
                ],
            }),
    });
    const connections = await registry.list();
    assert.equal(
        connections.find((item) => item.id === 'openai-api').status,
        'not_configured'
    );
    assert.deepEqual(
        connections.find((item) => item.id === 'gemini-api').models,
        [{ id: 'gemini-fast', name: 'Fast', maxOutputTokens: 8192 }]
    );
    assert.doesNotMatch(
        JSON.stringify(connections),
        /synthetic-secret|never expose/
    );
    await assert.rejects(
        registry.execute({ connection: 'gemini-api', model: 'unknown' }, {}),
        { code: 'AI_LAYOUT_MODEL_UNAVAILABLE' }
    );
    assert.deepEqual(await listAPIModels('openai-api', ''), []);
});

test('an expired API key becomes a reconnect state without leaking upstream response text', async () => {
    const registry = createAIConnections({
        discoverCLI: async () => [],
        credentials: async () => ({ apiKey: 'synthetic-secret' }),
        fetchImpl: async () =>
            new Response('secret debug trace', { status: 401 }),
    });
    const connections = await registry.list();
    assert.equal(connections[0].status, 'auth_required');
    assert.doesNotMatch(JSON.stringify(connections), /secret/);
});

test('inference access failures disable only that connection until an explicit refresh', async (t) => {
    let now = 100000;
    t.mock.method(Date, 'now', () => now);
    for (const [code, status] of [
        ['AI_LAYOUT_ACCOUNT_RESTRICTED', 'account_restricted'],
        ['AI_LAYOUT_ACCESS_DENIED', 'auth_required'],
    ]) {
        let executions = 0;
        const registry = createAIConnections({
            credentials: async () => ({}),
            discoverCLI: async () =>
                ['agy-cli', 'claude-cli'].map((id) => ({
                    id,
                    kind: 'cli',
                    status: 'detected',
                    models: [{ id: 'default', name: 'CLI default' }],
                })),
            runCLI: async () => {
                executions++;
                throw Object.assign(new Error('safe message'), { code });
            },
        });
        const selection = { connection: 'agy-cli', model: 'default' };
        await assert.rejects(registry.execute(selection, {}), { code });
        const entries = await registry.list();
        assert.equal(
            entries.find((item) => item.id === 'agy-cli').status,
            status
        );
        assert.deepEqual(
            entries.find((item) => item.id === 'agy-cli').models,
            []
        );
        assert.equal(
            entries.find((item) => item.id === 'claude-cli').status,
            'detected'
        );
        await assert.rejects(registry.assertAvailable(selection), { code });
        assert.equal(executions, 1);
        now += 30001;
        assert.equal(
            (await registry.list()).find((item) => item.id === 'agy-cli')
                .status,
            status
        );
        await registry.list(true);
        await registry.assertAvailable(selection);
        assert.equal(executions, 1); // Refresh is metadata-only, never inference.
    }
});

test('an in-flight access failure also disables a catalog refreshed by another client', async () => {
    let rejectInference;
    let started;
    const running = new Promise((resolve) => {
        started = resolve;
    });
    const registry = createAIConnections({
        credentials: async () => ({}),
        discoverCLI: async () => [
            {
                id: 'agy-cli',
                kind: 'cli',
                status: 'detected',
                models: [{ id: 'default', name: 'CLI default' }],
            },
        ],
        runCLI: async () => {
            started();
            return new Promise((_resolve, reject) => {
                rejectInference = reject;
            });
        },
    });
    const selection = { connection: 'agy-cli', model: 'default' };
    const failed = assert.rejects(registry.execute(selection, {}), {
        code: 'AI_LAYOUT_ACCOUNT_RESTRICTED',
    });
    await running;
    await registry.list(true);
    rejectInference(
        new DomainLayoutError(
            403,
            'AI_LAYOUT_ACCOUNT_RESTRICTED',
            'Account unavailable'
        )
    );
    await failed;
    assert.equal(
        (await registry.list()).find((item) => item.id === 'agy-cli').status,
        'account_restricted'
    );
});

test('context-check account restrictions retain their actionable code before full inference', async () => {
    let calls = 0;
    await assert.rejects(
        classifyDomains(
            {
                connection: 'agy-cli',
                model: 'default',
                tables: [{ id: 'school', name: 'school', fields: [] }],
                relationships: [],
                guidance: 'School ownership',
            },
            {
                execute: async () => {
                    calls++;
                    throw new DomainLayoutError(
                        403,
                        'AI_LAYOUT_ACCOUNT_RESTRICTED',
                        'Account unavailable'
                    );
                },
            }
        ),
        { code: 'AI_LAYOUT_ACCOUNT_RESTRICTED' }
    );
    assert.equal(calls, 1);
});

test('non-OpenAI classification checks context through the chosen connection with no hidden OpenAI dependency', async () => {
    const calls = [];
    const result = await classifyDomains(
        {
            connection: 'gemini-api',
            model: 'gemini-fast',
            contextCheck: { connection: 'gemini-api', model: 'gemini-fast' },
            tables: [{ id: 'school', name: 'school', fields: [] }],
            relationships: [],
            guidance: 'a completely unrelated request',
        },
        {
            execute: async (selection, task) => {
                calls.push(selection);
                if (calls.length === 1) return { relevance: 'uncertain' };
                assert.equal(task.input.business_guidance, '');
                return {
                    domains: [{ id: 'education', name: 'Education' }],
                    assignments: [
                        {
                            tableId: 'school',
                            domainId: 'education',
                            role: 'core',
                            confidence: 'high',
                            reason: 'School lifecycle',
                        },
                    ],
                };
            },
        }
    );
    assert.equal(result.guidanceStatus, 'ignored');
    assert.deepEqual(calls, [
        { connection: 'gemini-api', model: 'gemini-fast' },
        { connection: 'gemini-api', model: 'gemini-fast' },
    ]);
});

test('invalid context decisions stop before classification; refusal and truncation never become usable data', async () => {
    let calls = 0;
    await assert.rejects(
        classifyDomains(
            {
                connection: 'anthropic-api',
                model: 'claude-light',
                tables: [{ id: 'one', name: 'one', fields: [] }],
                relationships: [],
                guidance: 'context',
            },
            {
                execute: async () => {
                    calls++;
                    return { relevance: 'maybe' };
                },
            }
        ),
        { code: 'AI_LAYOUT_CONTEXT_CHECK_FAILED' }
    );
    assert.equal(calls, 1);
    for (const [connection, data, code] of [
        ['anthropic-api', { stop_reason: 'refusal' }, 'AI_LAYOUT_REFUSED'],
        [
            'anthropic-api',
            { stop_reason: 'max_tokens' },
            'AI_LAYOUT_INCOMPLETE',
        ],
        [
            'gemini-api',
            { candidates: [{ finishReason: 'MAX_TOKENS' }] },
            'AI_LAYOUT_INCOMPLETE',
        ],
        [
            'gemini-api',
            { promptFeedback: { blockReason: 'SAFETY' } },
            'AI_LAYOUT_REFUSED',
        ],
    ])
        await assert.rejects(
            generateAPIJSON({
                connection,
                key: 'synthetic',
                model: 'model',
                fetchImpl: async () => Response.json(data),
            }),
            { code }
        );
});
