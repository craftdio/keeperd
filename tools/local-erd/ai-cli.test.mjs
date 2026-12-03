import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    mkdtemp,
    mkdir,
    writeFile,
    rm,
    access,
    realpath,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCLIConnections, findCLI, runCLIProcess } from './ai-cli.mjs';

const flags =
    '--output-schema --ignore-user-config --ephemeral --json-schema --tools --safe-mode --strict-mcp-config --output-format --settings --disable-slash-commands';

test('CLI compatibility reads help emitted on stderr without mixing inference stderr into JSON', async (t) => {
    const directory = await mkdtemp(
        path.join(os.tmpdir(), 'keeperd-cli-help-')
    );
    t.after(() => rm(directory, { recursive: true, force: true }));
    const command = path.join(directory, 'agy.mjs');
    await writeFile(
        command,
        `if (process.argv.includes('--help')) console.error(${JSON.stringify(flags)}); else { console.error('private log'); console.log('{}'); }`
    );
    const cli = createCLIConnections({
        find: async (name) => (name === 'agy' ? command : undefined),
    });
    const entry = (await cli.discover()).find((item) => item.id === 'agy-cli');
    assert.equal(entry.status, 'detected');
    assert.doesNotMatch(JSON.stringify(entry), /private log/);
    assert.equal((await runCLIProcess(command, [])).trim(), '{}');
});

test('CLI discovery can be disabled without touching installed tools or account state', async () => {
    const cli = createCLIConnections({
        env: { KEEPERD_AI_CLI: '0' },
        find: async () => {
            throw new Error('must not probe');
        },
    });
    assert.ok(
        (await cli.discover()).every(
            (connection) => connection.status === 'disabled'
        )
    );
});

test('CLI detection distinguishes missing, incompatible and unauthenticated installations', async () => {
    const cli = createCLIConnections({
        find: async (name) =>
            name === 'agy' ? undefined : `/synthetic/${name}`,
        run: async (command, args) => {
            if (args.includes('--help'))
                return command.endsWith('codex') ? 'old version' : flags;
            if (args[0] === 'models') return '';
            if (args[0] === 'auth') return JSON.stringify({ loggedIn: false });
            throw new Error();
        },
    });
    const connections = await cli.discover();
    assert.equal(
        connections.find((item) => item.id === 'claude-cli').status,
        'auth_required'
    );
    assert.equal(
        connections.find((item) => item.id === 'codex-cli').status,
        'unsupported'
    );
    assert.equal(
        connections.find((item) => item.id === 'agy-cli').status,
        'not_installed'
    );
    assert.doesNotMatch(JSON.stringify(connections), /synthetic/);
});

test('Gemini CLI is never discovered or executed even when installed', async () => {
    const probed = [];
    const cli = createCLIConnections({
        env: {},
        find: async (name) => {
            probed.push(name);
            return name === 'gemini' ? '/synthetic/gemini' : undefined;
        },
        run: async () => {
            assert.fail('must not run the removed Gemini CLI');
        },
    });
    const connections = await cli.discover();
    assert.ok(!probed.includes('gemini'));
    assert.ok(!connections.some((item) => item.id === 'gemini-cli'));
    assert.ok(connections.some((item) => item.id === 'agy-cli'));
    await assert.rejects(
        cli.execute({ connection: 'gemini-cli', model: 'default' }, {}),
        { code: 'AI_LAYOUT_KEY_REQUIRED' }
    );
});

test('Codex discovery performs only handshake, account and model reads and returns no account identity', async () => {
    const methods = [];
    const cli = createCLIConnections({
        find: async (name) =>
            name === 'codex' ? '/synthetic/codex' : undefined,
        run: async (command, args, options) => {
            if (args.includes('--help')) return flags;
            const sent = {
                write(text) {
                    methods.push(JSON.parse(text).method);
                },
            };
            assert.equal(JSON.parse(options.input).method, 'initialize');
            options.inspect('{"id":0,"result":{}}', sent);
            options.inspect(
                '{"id":1,"result":{"account":{"type":"chatgpt","email":"private@example.test"}}}',
                sent
            );
            return options.inspect(
                '{"id":2,"result":{"data":[{"model":"gpt-6-luna","displayName":"6 Luna"},{"model":"hidden","hidden":true}],"nextCursor":null}}',
                sent
            );
        },
    });
    const connections = await cli.discover();
    assert.deepEqual(connections[0].models, [
        { id: 'gpt-6-luna', name: '6 Luna' },
    ]);
    assert.deepEqual(methods, ['initialized', 'account/read', 'model/list']);
    assert.doesNotMatch(JSON.stringify(connections), /private@example/);
});

test('Antigravity metadata reports required login without claiming an installation is connected', async () => {
    const cli = createCLIConnections({
        find: async (name) => (name === 'agy' ? '/synthetic/agy' : undefined),
        run: async (_command, args) => {
            if (args.includes('--help')) return flags;
            throw Object.assign(new Error('private account metadata'), {
                code: 'AI_LAYOUT_ACCESS_DENIED',
            });
        },
    });
    const entry = (await cli.discover()).find((item) => item.id === 'agy-cli');
    assert.equal(entry.status, 'auth_required');
    assert.deepEqual(entry.models, []);
    assert.doesNotMatch(JSON.stringify(entry), /private account/);
});

test('CLI inference passes untrusted schema only on stdin, isolates files and strips unrelated secrets', async () => {
    const calls = [];
    const cli = createCLIConnections({
        env: {
            HOME: '/synthetic-home',
            PATH: '/bin',
            UNRELATED_SECRET: 'do-not-forward',
            OPENAI_API_KEY: 'do-not-forward',
        },
        find: async (name) => `/synthetic/${name}`,
        run: async (command, args, options) => {
            if (args.includes('--help')) return flags;
            if (args[0] === 'models') return '';
            if (args[0] === 'auth') return JSON.stringify({ loggedIn: true });
            if (args[0] === 'app-server')
                return {
                    status: 'ready',
                    models: [{ id: 'gpt-6-luna', name: '6 Luna' }],
                };
            assert.equal(options.env.UNRELATED_SECRET, undefined);
            assert.equal(options.env.OPENAI_API_KEY, undefined);
            assert.ok(
                options.input.includes('$(touch /tmp/should-never-exist)')
            );
            assert.ok(!args.some((value) => value.includes('$(touch')));
            calls.push({ command, args, directory: options.cwd });
            if (command.endsWith('codex')) {
                await writeFile(args[args.indexOf('-o') + 1], '{"value":"ok"}');
                return '';
            }
            return JSON.stringify({
                status: 'SUCCESS',
                response: '{"value":"ok"}',
                structured_output: { value: 'ok' },
            });
        },
    });
    await cli.discover();
    for (const [connection, model] of [
        ['codex-cli', 'gpt-6-luna'],
        ['claude-cli', 'haiku'],
        ['agy-cli', 'default'],
    ]) {
        const result = await cli.execute(
            { connection, model },
            {
                system: 'Classify',
                schema: { type: 'object' },
                input: { name: '$(touch /tmp/should-never-exist)' },
            }
        );
        assert.deepEqual(result, { value: 'ok' });
        await assert.rejects(access(calls.at(-1).directory), {
            code: 'ENOENT',
        });
    }
    assert.ok(calls[0].args.includes('--ignore-user-config'));
    assert.ok(calls[1].args.includes('--strict-mcp-config'));
    assert.ok(calls[1].args.includes('--safe-mode'));
    assert.ok(!calls[1].args.includes('--bare'));
    const agy = calls[2].args;
    assert.ok(agy.includes('--disable-slash-commands'));
    assert.ok(!agy.includes('--tool-permission'));
    assert.ok(!agy.includes('--dangerously-skip-permissions'));
    const settings = JSON.parse(agy[agy.indexOf('--settings') + 1]);
    assert.equal(settings.agentMode, '');
    assert.equal(settings.toolPermission, 'strict');
    assert.equal(settings.allowNonWorkspaceAccess, false);
    assert.equal(settings.useG1Credits, false);
    for (const action of [
        'read_file',
        'write_file',
        'read_url',
        'execute_url',
        'command',
        'mcp',
    ])
        assert.ok(settings.permissions.deny.includes(`${action}(*)`));
});

test('CLI account restrictions remain distinct from missing login, quota and unknown failures', async () => {
    for (const [message, code] of [
        [
            'Sorry, this account is ineligible to use Antigravity. private@example.test',
            'AI_LAYOUT_ACCOUNT_RESTRICTED',
        ],
        [
            "This Google Workspace account can't use Antigravity for individuals",
            'AI_LAYOUT_ACCOUNT_RESTRICTED',
        ],
        ['Log in first', 'AI_LAYOUT_ACCESS_DENIED'],
        ['Quota exceeded', 'AI_LAYOUT_RATE_LIMITED'],
        ['Something went wrong', 'AI_LAYOUT_CLI_FAILED'],
    ]) {
        await assert.rejects(
            runCLIProcess(process.execPath, [
                '-e',
                `console.error(${JSON.stringify(message)});process.exit(1)`,
            ]),
            (error) => error.code === code && !error.message.includes(message)
        );
    }
    const cli = createCLIConnections({
        find: async (name) => (name === 'agy' ? '/synthetic/agy' : undefined),
        run: async (_command, args) => {
            if (args.includes('--help')) return flags;
            if (args[0] === 'models')
                throw Object.assign(new Error('private account details'), {
                    code: 'AI_LAYOUT_ACCOUNT_RESTRICTED',
                });
            return JSON.stringify({
                status: 'ERROR',
                error: 'This account is ineligible',
            });
        },
    });
    const entry = (await cli.discover()).find((item) => item.id === 'agy-cli');
    assert.equal(entry.status, 'account_restricted');
    assert.deepEqual(entry.models, []);
    assert.doesNotMatch(JSON.stringify(entry), /private account details/);
    await assert.rejects(
        cli.execute(
            { connection: 'agy-cli', model: 'default' },
            { system: '', input: {}, schema: {} }
        ),
        { code: 'AI_LAYOUT_ACCOUNT_RESTRICTED' }
    );
});

test('process runner enforces timeouts, cancellation and output size without exposing stderr', async () => {
    await assert.rejects(
        runCLIProcess(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {
            timeout: 50,
        }),
        { code: 'AI_LAYOUT_UNAVAILABLE' }
    );
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(
        runCLIProcess(process.execPath, [], { signal: abort.signal }),
        { code: 'AI_LAYOUT_CANCELLED' }
    );
    await assert.rejects(
        runCLIProcess(
            process.execPath,
            ['-e', 'console.log("x".repeat(2000))'],
            { limit: 100 }
        ),
        { code: 'AI_LAYOUT_TOO_LARGE' }
    );
    await assert.rejects(
        runCLIProcess(process.execPath, [
            '-e',
            'console.error("secret authentication failed");process.exit(1)',
        ]),
        (error) =>
            error.code === 'AI_LAYOUT_ACCESS_DENIED' &&
            !error.message.includes('secret')
    );
});

test('finder ignores relative PATH entries and requires an executable', async (t) => {
    const directory = await mkdtemp(
        path.join(os.tmpdir(), 'keeperd-cli-find-')
    );
    t.after(() => rm(directory, { recursive: true, force: true }));
    await writeFile(
        path.join(directory, 'synthetic-cli'),
        '#!/bin/sh\nexit 0',
        { mode: 0o700 }
    );
    assert.equal(
        await findCLI('synthetic-cli', {
            env: { PATH: directory },
            home: directory,
        }),
        await realpath(path.join(directory, 'synthetic-cli'))
    );
    assert.equal(
        await findCLI('synthetic-cli', { env: { PATH: '.' }, home: directory }),
        undefined
    );
});

test('finder uses the newest desktop Claude Code runtime when no standalone CLI is installed', async (t) => {
    const home = await mkdtemp(
        path.join(os.tmpdir(), 'keeperd-claude-desktop-')
    );
    t.after(() => rm(home, { recursive: true, force: true }));
    let newest;
    for (const version of ['2.1.9', '2.1.333']) {
        const directory = path.join(
            home,
            'Library/Application Support/Claude/claude-code',
            version,
            'abcdef123456',
            'claude.app/Contents/MacOS'
        );
        await mkdir(directory, { recursive: true });
        const executable = path.join(directory, 'claude');
        await writeFile(executable, '#!/bin/sh\nexit 0', { mode: 0o700 });
        newest = executable;
    }
    const options = {
        env: { PATH: '/missing' },
        home,
        platform: 'darwin',
        systemFolders: [],
    };
    assert.equal(await findCLI('claude', options), await realpath(newest));
    const standalone = path.join(home, '.local/bin');
    await mkdir(standalone, { recursive: true });
    await writeFile(path.join(standalone, 'claude'), '#!/bin/sh\nexit 0', {
        mode: 0o700,
    });
    assert.equal(
        await findCLI('claude', options),
        await realpath(path.join(standalone, 'claude'))
    );
});

test('npm-installed JavaScript CLIs use the pinned Node runtime even with a minimal GUI PATH', async (t) => {
    const directory = await mkdtemp(
        path.join(os.tmpdir(), 'keeperd-cli-node-')
    );
    t.after(() => rm(directory, { recursive: true, force: true }));
    const file = path.join(directory, 'synthetic-cli.mjs');
    await writeFile(
        file,
        '#!/usr/bin/env node\nconsole.log(JSON.stringify({argument:process.argv[2]}));',
        { mode: 0o700 }
    );
    const output = await runCLIProcess(file, ['test-input'], {
        env: { PATH: '/missing-node' },
    });
    assert.deepEqual(JSON.parse(output), { argument: 'test-input' });
});

test('CLI progress emits public text and actual model while excluding stderr and thinking', async () => {
    const events = [];
    const lines = [
        {
            type: 'system',
            subtype: 'init',
            model: 'actual-model',
            session_id: 'native-id',
        },
        {
            type: 'assistant',
            message: {
                content: [
                    { type: 'thinking', thinking: 'PRIVATE_THINKING' },
                    { type: 'text', text: 'public text' },
                ],
            },
        },
        {
            type: 'item.completed',
            item: { type: 'agent_message', text: 'public codex' },
        },
        {
            type: 'item.completed',
            item: { type: 'agent_message', text: '{"result":"final"}' },
        },
        {
            type: 'item.started',
            item: {
                id: 'cmd-1',
                type: 'command_execution',
                command: 'rg domain-layout src',
            },
        },
        {
            type: 'item.completed',
            item: {
                id: 'cmd-1',
                type: 'command_execution',
                command: 'rg domain-layout src',
                aggregated_output: 'DO_NOT_FORWARD_COMMAND_OUTPUT',
            },
        },
        {
            type: 'assistant',
            message: {
                content: [
                    {
                        type: 'tool_use',
                        id: 'tool-1',
                        name: 'Read',
                        input: { file_path: 'private-file' },
                    },
                ],
            },
        },
        {
            type: 'user',
            message: {
                content: [
                    {
                        type: 'tool_result',
                        tool_use_id: 'tool-1',
                        content: 'DO_NOT_FORWARD_TOOL_OUTPUT',
                        is_error: true,
                    },
                ],
            },
        },
    ];
    await runCLIProcess(
        process.execPath,
        [
            '-e',
            `console.error('PRIVATE_STDERR');for(const line of ${JSON.stringify(lines)})console.log(JSON.stringify(line));`,
        ],
        { onProgress: (e) => events.push(e) }
    );
    assert(events.some((e) => e.model === 'actual-model'));
    assert(events.some((e) => e.text === 'public text'));
    assert(events.some((e) => e.text === 'public codex'));
    assert(
        events.some((e) => e.kind === 'message' && e.text === 'public codex')
    );
    assert(
        events.some(
            (e) => e.kind === 'output' && e.text === '{"result":"final"}'
        )
    );
    assert(
        events.some(
            (e) =>
                e.kind === 'activity' &&
                e.message === 'rg domain-layout src' &&
                e.event === 'started'
        )
    );
    assert(
        events.some((e) => e.kind === 'activity' && e.event === 'completed')
    );
    assert(
        events.some((e) => e.kind === 'activity' && e.event === 'requested')
    );
    assert(events.some((e) => e.kind === 'activity' && e.event === 'error'));
    assert(!JSON.stringify(events).includes('DO_NOT_FORWARD'));
    assert(!JSON.stringify(events).includes('PRIVATE_THINKING'));
    assert(!JSON.stringify(events).includes('PRIVATE_STDERR'));
});
