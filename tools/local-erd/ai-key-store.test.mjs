import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    chmod,
    lstat,
    mkdtemp,
    readFile,
    rm,
    symlink,
    writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAIKeyStore } from './ai-key-store.mjs';
import { createDomainLayoutApi } from './domain-layout.mjs';
import { createServer } from 'node:http';
import { once } from 'node:events';

test('API keys persist only in a private local file and can be replaced or removed', async (t) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'keeperd-ai-keys-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const store = createAIKeyStore({ directory });
    assert.deepEqual(await store.read(), {});
    await store.set('gemini-api', 'synthetic-google-secret');
    await store.set('anthropic-api', 'synthetic-anthropic-secret');
    assert.equal(
        (await createAIKeyStore({ directory }).read()).GEMINI_API_KEY,
        'synthetic-google-secret'
    );
    if (process.platform !== 'win32')
        assert.equal(
            (await lstat(path.join(directory, 'ai-credentials.json'))).mode &
                0o777,
            0o600
        );
    await store.set('gemini-api', '');
    assert.deepEqual(await store.read(), {
        ANTHROPIC_API_KEY: 'synthetic-anthropic-secret',
    });
    await assert.rejects(store.set('__proto__', 'synthetic-secret'), {
        code: 'AI_LAYOUT_INVALID_INPUT',
    });
    await assert.rejects(store.set('codex-cli', 'synthetic-secret'), {
        code: 'AI_LAYOUT_INVALID_INPUT',
    });
    await assert.rejects(store.set('openai-api', 'secret\ninvalid'), {
        code: 'AI_LAYOUT_INVALID_INPUT',
    });
});

test('credential storage refuses symlinks and broadly readable secret files', async (t) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'keeperd-ai-keys-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const file = path.join(directory, 'ai-credentials.json');
    const target = path.join(directory, 'unrelated.json');
    await writeFile(target, '{"keep":"unchanged"}');
    await symlink(target, file);
    const store = createAIKeyStore({ directory });
    await assert.rejects(store.set('openai-api', 'synthetic-secret'), {
        code: 'AI_LAYOUT_CONFIG_ERROR',
    });
    assert.equal(await readFile(target, 'utf8'), '{"keep":"unchanged"}');
    await rm(file);
    await store.set('openai-api', 'synthetic-secret');
    if (process.platform !== 'win32') {
        await chmod(file, 0o644);
        await assert.rejects(store.read(), { code: 'AI_LAYOUT_CONFIG_ERROR' });
    }
});

test('saving keys requires the local intent header and never returns a key or starts inference', async (t) => {
    const directory = await mkdtemp(
        path.join(os.tmpdir(), 'keeperd-ai-key-api-')
    );
    t.after(() => rm(directory, { recursive: true, force: true }));
    const store = createAIKeyStore({ directory });
    let refreshed = 0;
    const server = createServer(
        createDomainLayoutApi({
            keyStore: store,
            credentials: async () => ({}),
            connections: {
                list: async () => {
                    refreshed++;
                    return [];
                },
            },
            fetchImpl: () => {
                throw new Error('inference must not run');
            },
        })
    );
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    const url = `http://127.0.0.1:${server.address().port}/api/ai/domain-layout`;
    const body = JSON.stringify({
        operation: 'save-key',
        connection: 'openai-api',
        key: 'synthetic-secret',
    });
    assert.equal((await fetch(url, { method: 'POST', body })).status, 403);
    assert.deepEqual(await store.read(), {});
    const response = await fetch(url, {
        method: 'POST',
        body,
        headers: {
            'Content-Type': 'application/json',
            'X-Local-ERD': 'ai-layout',
        },
    });
    assert.deepEqual(await response.json(), { saved: true });
    assert.equal(refreshed, 1);
    assert.equal((await store.read()).OPENAI_API_KEY, 'synthetic-secret');
});

test('missing classification credentials are rejected before a separately configured paid context check', async (t) => {
    const calls = [];
    const server = createServer(
        createDomainLayoutApi({
            credentials: async () => ({
                apiKey: 'synthetic-openai-secret',
                keys: { OPENAI_API_KEY: 'synthetic-openai-secret' },
                cliEnabled: false,
            }),
            fetchImpl: async (url) => {
                calls.push(url);
                assert.equal(url, 'https://api.openai.com/v1/models');
                return Response.json({ data: [{ id: 'gpt-6-luna' }] });
            },
        })
    );
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    const response = await fetch(
        `http://127.0.0.1:${server.address().port}/api/ai/domain-layout`,
        {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Local-ERD': 'ai-layout',
            },
            body: JSON.stringify({
                connection: 'gemini-api',
                model: 'gemini-flash',
                contextCheck: { connection: 'openai-api', model: 'gpt-6-luna' },
                guidance: 'School context',
                tables: [{ id: 'school', name: 'school', fields: [] }],
                relationships: [],
            }),
        }
    );
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, 'AI_LAYOUT_KEY_REQUIRED');
    assert.deepEqual(calls, ['https://api.openai.com/v1/models']);
});
