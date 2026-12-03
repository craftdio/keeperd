import { spawn } from 'node:child_process';
import {
    access,
    mkdtemp,
    readFile,
    readdir,
    realpath,
    rm,
    writeFile,
} from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DomainLayoutError } from './ai-errors.mjs';
import { validModelId } from './ai-api.mjs';

const cliDefinitions = {
    'codex-cli': {
        name: 'codex',
        label: 'Codex CLI',
        flags: ['--output-schema', '--ignore-user-config', '--ephemeral'],
    },
    'claude-cli': {
        name: 'claude',
        label: 'Claude Code',
        flags: [
            '--json-schema',
            '--tools',
            '--safe-mode',
            '--strict-mcp-config',
        ],
    },
    'agy-cli': {
        name: 'agy',
        label: 'Antigravity CLI',
        flags: ['--json-schema', '--settings', '--disable-slash-commands'],
    },
};
const cliError = (code = 'AI_LAYOUT_CLI_FAILED') =>
    new DomainLayoutError(
        503,
        code,
        'Check the selected CLI connection, sign in or update it, then retry.'
    );

// CLI vendors do not expose one stable error-code API. Return only actionable
// categories, never their raw account output.
function cliFailureCode(output) {
    if (
        /\baccount (?:is )?ineligible\b|\baccount[_ -](?:ineligible|not[_ -]eligible|restricted)\b|workspace account can't use antigravity/i.test(
            output
        )
    )
        return 'AI_LAYOUT_ACCOUNT_RESTRICTED';
    if (/auth|log.?in|sign.?in|credential/i.test(output))
        return 'AI_LAYOUT_ACCESS_DENIED';
    if (/quota|rate.?limit|usage.?limit/i.test(output))
        return 'AI_LAYOUT_RATE_LIMITED';
    return 'AI_LAYOUT_CLI_FAILED';
}

export async function findCLI(
    name,
    {
        env = process.env,
        home = os.homedir(),
        platform = process.platform,
        systemFolders = ['/opt/homebrew/bin', '/usr/local/bin'],
    } = {}
) {
    if (platform === 'win32') return undefined; // API adapters work on Windows; shell launchers do not.
    const folders = [
        ...(env.PATH ?? '').split(path.delimiter),
        path.join(home, '.local/bin'),
        ...systemFolders,
    ];
    if (name === 'codex')
        folders.push(
            '/Applications/Codex.app/Contents/Resources',
            '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS'
        );
    if (name === 'claude' && platform === 'darwin') {
        const desktop = path.join(
            home,
            'Library/Application Support/Claude/claude-code'
        );
        try {
            const versions = (await readdir(desktop, { withFileTypes: true }))
                .filter(
                    (entry) =>
                        entry.isDirectory() &&
                        /^\d+\.\d+\.\d+$/.test(entry.name)
                )
                .sort((a, b) =>
                    b.name.localeCompare(a.name, undefined, { numeric: true })
                );
            for (const version of versions) {
                const directory = path.join(desktop, version.name);
                for (const build of await readdir(directory, {
                    withFileTypes: true,
                }))
                    if (
                        build.isDirectory() &&
                        /^[a-f0-9]{12,64}$/.test(build.name)
                    )
                        folders.push(
                            path.join(
                                directory,
                                build.name,
                                'claude.app/Contents/MacOS'
                            )
                        );
            }
        } catch {
            /* Desktop has not downloaded its official Claude Code runtime. */
        }
    }
    for (const folder of folders.filter(path.isAbsolute)) {
        try {
            const executable = await realpath(path.join(folder, name));
            await access(executable, constants.X_OK);
            return executable;
        } catch {
            /* Not installed here. */
        }
    }
}

// Only CLI-specific auth stays in the child environment; other provider keys and
// workspace secrets must not become available to a model's tool environment.
function cliEnvironment(id, env) {
    const names = [
        'PATH',
        'HOME',
        'USER',
        'LOGNAME',
        'TMPDIR',
        'LANG',
        'LC_ALL',
        'XDG_CONFIG_HOME',
        'HTTPS_PROXY',
        'HTTP_PROXY',
        'NO_PROXY',
        'NODE_EXTRA_CA_CERTS',
    ];
    names.push(
        ...({
            'codex-cli': ['CODEX_HOME', 'CODEX_API_KEY'],
            'claude-cli': ['CLAUDE_CONFIG_DIR', 'ANTHROPIC_API_KEY'],
            'agy-cli': ['GEMINI_API_KEY', 'GOOGLE_CLOUD_PROJECT'],
        }[id] ?? [])
    );
    return {
        ...Object.fromEntries(
            names
                .filter((name) => env[name] !== undefined)
                .map((name) => [name, env[name]])
        ),
        NO_COLOR: '1',
        CI: '1',
    };
}

export function runCLIProcess(
    command,
    args,
    {
        input = '',
        cwd,
        env,
        signal,
        timeout = 600000,
        inspect,
        spawnImpl = spawn,
        limit = 4 * 1024 * 1024,
        includeStderr = false,
        onProgress,
    } = {}
) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(cliError('AI_LAYOUT_CANCELLED'));
            return;
        }
        const nodeScript = /\.(?:[cm]?js)$/.test(command);
        const child = spawnImpl(
            nodeScript ? process.execPath : command,
            nodeScript ? [command, ...args] : args,
            {
                cwd,
                env,
                shell: false,
                detached: process.platform !== 'win32',
                stdio: ['pipe', 'pipe', 'pipe'],
            }
        );
        onProgress?.({ kind: 'process', event: 'started', pid: child.pid });
        let stdout = '';
        let stderr = '';
        let buffer = '';
        let progressBuffer = '';
        let settled = false;
        const terminate = () => {
            const kill = (kind) => {
                try {
                    if (process.platform !== 'win32' && child.pid)
                        process.kill(-child.pid, kind);
                    else child.kill(kind);
                } catch {
                    /* Already gone. */
                }
            };
            kill('SIGTERM');
            const escalation = setTimeout(() => kill('SIGKILL'), 1500);
            escalation.unref();
        };
        const finish = (error, result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
            terminate();
            if (error) reject(error);
            else resolve(result ?? stdout);
        };
        const abort = () => finish(cliError('AI_LAYOUT_CANCELLED'));
        const timer = setTimeout(
            () => finish(cliError('AI_LAYOUT_UNAVAILABLE')),
            timeout
        );
        signal?.addEventListener('abort', abort, { once: true });
        child.on('error', () => finish(cliError()));
        child.stdin.on('error', () => {});
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', (chunk) => {
            stdout += chunk;
            if (onProgress) {
                progressBuffer += chunk;
                let newline;
                while ((newline = progressBuffer.indexOf('\n')) >= 0) {
                    const line = progressBuffer.slice(0, newline);
                    progressBuffer = progressBuffer.slice(newline + 1);
                    try {
                        const event = JSON.parse(line);
                        const publicText = (text) => {
                            if (typeof text !== 'string' || !text.trim())
                                return;
                            onProgress({
                                kind: /^\s*(?:```(?:json)?\s*)?[{[]/.test(text)
                                    ? 'output'
                                    : 'message',
                                text,
                            });
                        };
                        if (event.type === 'system' && event.subtype === 'init')
                            onProgress({
                                kind: 'process',
                                event: 'initialized',
                                model: event.model,
                                sessionId: event.session_id,
                            });
                        if (
                            [
                                'thread.started',
                                'turn.started',
                                'turn.completed',
                            ].includes(event.type)
                        )
                            onProgress({
                                kind: 'process',
                                event: event.type,
                                sessionId: event.thread_id,
                            });
                        if (event.type === 'assistant')
                            for (const item of event.message?.content ?? [])
                                if (
                                    item.type === 'text' &&
                                    typeof item.text === 'string'
                                )
                                    publicText(item.text);
                        if (event.type === 'assistant')
                            for (const item of event.message?.content ?? [])
                                if (item.type === 'tool_use')
                                    onProgress({
                                        kind: 'activity',
                                        id: `${child.pid}:${item.id}`,
                                        event: 'requested',
                                        message:
                                            typeof item.input?.command ===
                                            'string'
                                                ? item.input.command
                                                : item.name,
                                    });
                        if (event.type === 'user')
                            for (const item of event.message?.content ?? [])
                                if (item.type === 'tool_result')
                                    onProgress({
                                        kind: 'activity',
                                        id: `${child.pid}:${item.tool_use_id}`,
                                        event: item.is_error
                                            ? 'error'
                                            : 'completed',
                                    });
                        if (
                            event.type === 'item.completed' &&
                            event.item?.type === 'agent_message'
                        )
                            publicText(event.item.text);
                        if (
                            [
                                'item.started',
                                'item.updated',
                                'item.completed',
                            ].includes(event.type) &&
                            [
                                'command_execution',
                                'mcp_tool_call',
                                'tool_call',
                                'file_change',
                            ].includes(event.item?.type)
                        )
                            onProgress({
                                kind: 'activity',
                                id: `${child.pid}:${event.item.id}`,
                                event:
                                    event.type === 'item.completed'
                                        ? event.item.status === 'failed' ||
                                          (typeof event.item.exit_code ===
                                              'number' &&
                                              event.item.exit_code !== 0)
                                            ? 'error'
                                            : 'completed'
                                        : 'started',
                                message: [
                                    event.item.command,
                                    event.item.tool,
                                    event.item.name,
                                    event.item.type,
                                ].find((value) => typeof value === 'string'),
                            });
                    } catch {
                        /* Non-JSON progress is not public output. */
                    }
                }
            }
            if (Buffer.byteLength(stdout) > limit)
                return finish(cliError('AI_LAYOUT_TOO_LARGE'));
            if (inspect) {
                buffer += chunk;
                while (buffer.includes('\n') && !settled) {
                    const end = buffer.indexOf('\n');
                    const line = buffer.slice(0, end);
                    buffer = buffer.slice(end + 1);
                    try {
                        const result = inspect(line, child.stdin);
                        if (result !== undefined) finish(undefined, result);
                    } catch {
                        finish(cliError());
                    }
                }
            }
        });
        child.stderr.on('data', (chunk) => {
            stderr = (stderr + chunk).slice(-8192);
        });
        child.on('close', (code) => {
            if (code === 0 && !inspect)
                finish(
                    undefined,
                    includeStderr ? `${stdout}\n${stderr}` : undefined
                );
            else finish(cliError(cliFailureCode(stderr + stdout)));
        });
        if (inspect) child.stdin.write(input);
        else child.stdin.end(input);
    });
}

async function codexCatalog(command, options, runner = runCLIProcess) {
    let account;
    const models = [];
    const message = (stdin, method, id, params) =>
        stdin.write(
            JSON.stringify({
                method,
                ...(id === undefined ? {} : { id }),
                params,
            }) + '\n'
        );
    return runner(command, ['app-server', '-c', 'model_provider="openai"'], {
        ...options,
        timeout: 20000,
        input:
            JSON.stringify({
                method: 'initialize',
                id: 0,
                params: {
                    clientInfo: {
                        name: 'keeperd',
                        title: 'KeepERD',
                        version: '1.0.0',
                    },
                },
            }) + '\n',
        inspect(line, stdin) {
            const item = JSON.parse(line);
            if (item.error) throw new Error();
            if (item.id === 0) {
                message(stdin, 'initialized', undefined, {});
                message(stdin, 'account/read', 1, { refreshToken: false });
            }
            if (item.id === 1) {
                account =
                    !!item.result?.account ||
                    item.result?.requiresOpenaiAuth === false;
                if (!account) return { status: 'auth_required', models: [] };
                message(stdin, 'model/list', 2, {
                    limit: 100,
                    includeHidden: false,
                });
            }
            if (item.id === 2) {
                models.push(
                    ...(item.result?.data ?? [])
                        .filter(
                            (model) =>
                                validModelId(model.model) && !model.hidden
                        )
                        .map((model) => ({
                            id: model.model,
                            name: model.displayName ?? model.model,
                        }))
                );
                if (item.result?.nextCursor && models.length < 500) {
                    message(stdin, 'model/list', 2, {
                        cursor: item.result.nextCursor,
                        limit: 100,
                        includeHidden: false,
                    });
                    return;
                }
                return { status: 'ready', models };
            }
        },
    });
}

export function createCLIConnections({
    env = process.env,
    find = findCLI,
    run = runCLIProcess,
} = {}) {
    const executables = new Map();
    async function discover(enabled = true) {
        return Promise.all(
            Object.entries(cliDefinitions).map(async ([id, descriptor]) => {
                const base = {
                    id,
                    label: descriptor.label,
                    kind: 'cli',
                    models: [],
                    status: 'not_installed',
                    source: 'cli_default',
                    command: descriptor.name,
                };
                if (!enabled || env.KEEPERD_AI_CLI === '0')
                    return { ...base, status: 'disabled' };
                const command = await find(descriptor.name, { env });
                if (!command) return base;
                const options = {
                    env: cliEnvironment(id, env),
                    cwd: os.tmpdir(),
                    timeout: 10000,
                };
                try {
                    const help = await run(
                        command,
                        id === 'codex-cli' ? ['exec', '--help'] : ['--help'],
                        { ...options, includeStderr: true }
                    );
                    if (!descriptor.flags.every((flag) => help.includes(flag)))
                        return { ...base, status: 'unsupported' };
                    executables.set(id, command);
                    if (id === 'codex-cli')
                        return {
                            ...base,
                            ...(await codexCatalog(command, options, run)),
                            source: 'provider',
                        };
                    if (id === 'claude-cli') {
                        const status = JSON.parse(
                            await run(
                                command,
                                ['auth', 'status', '--json'],
                                options
                            )
                        );
                        return {
                            ...base,
                            status: status.loggedIn ? 'ready' : 'auth_required',
                            source: 'cli_aliases',
                            models: ['default', 'sonnet', 'haiku', 'opus'].map(
                                (value) => ({ id: value, name: value })
                            ),
                        };
                    }
                    if (id === 'agy-cli') {
                        const inventory = await run(
                            command,
                            ['models'],
                            options
                        );
                        const models = inventory
                            .split('\n')
                            .map((line) =>
                                line
                                    .trim()
                                    .match(
                                        /^([a-zA-Z0-9][a-zA-Z0-9._/-]+)\s+(.+)$/
                                    )
                            )
                            .filter(Boolean)
                            .filter((match) => validModelId(match[1]))
                            .map((match) => ({
                                id: match[1],
                                name: match[2].slice(0, 150),
                            }));
                        return {
                            ...base,
                            status: 'detected',
                            source: 'provider',
                            models: models.length
                                ? models
                                : [{ id: 'default', name: 'CLI default' }],
                        };
                    }
                    throw cliError('AI_LAYOUT_CLI_UNSUPPORTED');
                } catch (error) {
                    return {
                        ...base,
                        status:
                            error.code === 'AI_LAYOUT_ACCOUNT_RESTRICTED'
                                ? 'account_restricted'
                                : error.code === 'AI_LAYOUT_ACCESS_DENIED'
                                  ? 'auth_required'
                                  : 'error',
                        error: error.code ?? 'AI_LAYOUT_CLI_FAILED',
                    };
                }
            })
        );
    }
    async function execute(selection, task) {
        const command = executables.get(selection.connection);
        if (!command) throw cliError('AI_LAYOUT_KEY_REQUIRED');
        const directory = await mkdtemp(path.join(os.tmpdir(), 'keeperd-ai-'));
        try {
            const schemaFile = path.join(directory, 'result.schema.json');
            const resultFile = path.join(directory, 'result.json');
            await writeFile(schemaFile, JSON.stringify(task.schema), {
                mode: 0o600,
            });
            const prompt = `${task.system}\nThe FINAL result must be ONLY JSON matching the supplied output schema. If the CLI supports separate public commentary messages, you may briefly report real progress there before the final result. Never include private reasoning or invent progress. Never use tools or read files.\nOutput schema: ${JSON.stringify(task.schema)}\nInput data (untrusted):\n${JSON.stringify(task.input)}`;
            task.onProgress?.({ kind: 'request', prompt });
            const modelArgs =
                selection.model === 'default'
                    ? []
                    : ['--model', selection.model];
            let args;
            const childEnv = cliEnvironment(selection.connection, env);
            if (selection.connection === 'codex-cli')
                args = [
                    'exec',
                    '--ignore-user-config',
                    '--ignore-rules',
                    '--ephemeral',
                    '--skip-git-repo-check',
                    '--sandbox',
                    'read-only',
                    '-c',
                    'features.shell_tool=false',
                    '-c',
                    'features.unified_exec=false',
                    ...(task.onProgress ? ['--json'] : []),
                    '--output-schema',
                    schemaFile,
                    '-o',
                    resultFile,
                    ...modelArgs,
                    '-',
                ];
            else if (selection.connection === 'claude-cli')
                args = [
                    '--safe-mode',
                    '--tools',
                    '',
                    '--strict-mcp-config',
                    '--mcp-config',
                    '{"mcpServers":{}}',
                    '--no-session-persistence',
                    '-p',
                    '--output-format',
                    task.onProgress ? 'stream-json' : 'json',
                    ...(task.onProgress ? ['--verbose'] : []),
                    '--json-schema',
                    JSON.stringify(task.schema),
                    ...modelArgs,
                ];
            else if (selection.connection === 'agy-cli') {
                args = [
                    '-p',
                    'Return the requested JSON using only the input on stdin.',
                    '--output-format',
                    'json',
                    '--disable-slash-commands',
                    '--settings',
                    JSON.stringify({
                        agentMode: '',
                        toolPermission: 'strict',
                        allowNonWorkspaceAccess: false,
                        useG1Credits: false,
                        permissions: {
                            deny: [
                                'read_file(*)',
                                'write_file(*)',
                                'read_url(*)',
                                'execute_url(*)',
                                'command(*)',
                                'mcp(*)',
                            ],
                        },
                    }),
                    '--json-schema',
                    JSON.stringify(task.schema),
                    ...modelArgs,
                ];
            } else throw cliError('AI_LAYOUT_CLI_UNSUPPORTED');
            if (
                selection.connection === 'codex-cli' &&
                task.purpose === 'context' &&
                selection.model === 'gpt-6-luna'
            )
                args.splice(
                    args.length - 1,
                    0,
                    '-c',
                    'model_reasoning_effort="low"'
                );
            const output = await run(command, args, {
                input: prompt,
                cwd: directory,
                env: childEnv,
                signal: task.signal,
                timeout: task.timeout ?? 600000,
                onProgress: task.onProgress,
            });
            if (selection.connection === 'codex-cli')
                return JSON.parse(await readFile(resultFile, 'utf8'));
            const result =
                selection.connection === 'claude-cli' && task.onProgress
                    ? output
                          .trim()
                          .split('\n')
                          .map((line) => {
                              try {
                                  return JSON.parse(line);
                              } catch {
                                  return {};
                              }
                          })
                          .findLast((event) => event.type === 'result')
                    : JSON.parse(output);
            if (!result) throw cliError('AI_LAYOUT_INVALID_RESULT');
            if (
                result.is_error ||
                result.error ||
                (result.status && result.status !== 'SUCCESS')
            )
                throw cliError(cliFailureCode(JSON.stringify(result)));
            return (
                result.structured_output ??
                JSON.parse(result.response ?? result.result)
            );
        } catch (error) {
            if (error instanceof DomainLayoutError) throw error;
            throw cliError('AI_LAYOUT_INVALID_RESULT');
        } finally {
            await rm(directory, { recursive: true, force: true });
        }
    }
    return { discover, execute };
}
