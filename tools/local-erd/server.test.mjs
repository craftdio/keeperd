import { Database } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    mkdtempSync,
    mkdirSync,
    copyFileSync,
    writeFileSync,
    rmSync,
    readFileSync,
    chmodSync,
    existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { registerLocalRepository } from './local-source.mjs';

test(
    'local API registration, refs, validation, origin guard and source-isolated jobs work without gh',
    // This scenario starts multiple real Git/Node children and exercises both
    // workspace and diagnostic APIs. Per-request responsiveness is asserted
    // below; the whole-scenario budget also permits slower development hosts.
    { timeout: 60000 },
    async () => {
        const root = mkdtempSync(path.join(tmpdir(), 'chartdb-local-api-'));
        let child;
        try {
            const tools = path.join(root, 'tools/local-erd');
            mkdirSync(tools, { recursive: true });
            mkdirSync(path.join(root, 'src/lib/data/sql-import'), {
                recursive: true,
            });
            for (const name of [
                'local-branch-merge.ts',
                'repository-layout.ts',
                'data/sql-import/sql-dialect.js',
            ])
                copyFileSync(
                    new URL('../../src/lib/' + name, import.meta.url),
                    path.join(root, 'src/lib', name)
                );

            for (const file of [
                'server.mjs',
                'domain-layout.mjs',
                'domain-layout-budget.mjs',
                'ai-api.mjs',
                'ai-execution.mjs',
                'ai-cli.mjs',
                'ai-connections.mjs',
                'ai-errors.mjs',
                'ai-key-store.mjs',
                'domain-layout-prompt.mjs',
                'domain-layout-semantics.js',
                'node-runtime.mjs',
                'workspace-store.mjs',
                'layout-package.js',
                'workspace-selection.js',
                'layout-table-picker.js',
                'branches.mjs',
                'folder-picker.mjs',
                'library-store.mjs',
                'local-source.mjs',
                'local-branches.mjs',
                'local-branches-worker.mjs',
                'schema-replay.mjs',
                'flyway-config.mjs',
                'atlas-replay.mjs',
                'database-detection.mjs',
                'sql-database-detection.mjs',
                'diagnostics.mjs',
                'diagnostics-error.mjs',
                'diagnostics-schema.js',
                'keeperd-version.mjs',
                'diagnostics-api.mjs',
                'diagnostics-browser.js',
                'database-engines.js',
                'sync-errors.mjs',
                'git-credentials.mjs',
                'memory-cache.mjs',
                'build-state.mjs',
                'cli-command.mjs',
                'state-paths.mjs',
                'state-lock.mjs',
                'stop-control.mjs',
                'node-command.mjs',
                'open-browser.mjs',
            ])
                copyFileSync(
                    new URL(file, import.meta.url),
                    path.join(tools, file)
                );
            writeFileSync(
                path.join(tools, 'sync.mjs'),
                `import fs from 'node:fs';
const choiceFile = new URL('../../choice.json', import.meta.url);
const selection = process.argv.find(arg => arg.startsWith('--schema-source='));
if (fs.existsSync(new URL('../../cancel.txt', import.meta.url))) process.kill(process.pid, 'SIGTERM');
if (fs.existsSync(new URL('../../database-mismatch.json', import.meta.url))) {
    console.error(JSON.stringify({code:'DATABASE_TYPE_MISMATCH', error:'선택 MySQL, 자동 감지 PostgreSQL', schemaSelection:'sql:atlas-schema:api/schema/', databaseDetection:{status:'detected',engines:['postgresql'],evidence:[{path:'drizzle.config.ts',engines:['postgresql']}]}}));
    process.exitCode=1;
} else if (fs.existsSync(new URL('../../database-choice.json', import.meta.url)) && !process.argv.includes('--database=mysql')) {
    console.error(JSON.stringify({code:'DATABASE_SELECTION_REQUIRED', error:'DB 선택 필요', schemaSelection:'sql:atlas-schema:api/schema/', databaseDetection:{status:'ambiguous',engines:['mysql','postgresql'],evidence:[{path:'knexfile.js',engines:['mysql','postgresql']}]}}));
    process.exitCode=1;
} else if (fs.existsSync(choiceFile) && !selection) {
    console.error(JSON.stringify({code:'SCHEMA_SELECTION_REQUIRED', error:'스키마 선택 필요', candidates:[{id:'sql:atlas-schema:api/schema/',path:'api/schema/*.sql',files:1,evidence:'SQL 감지',label:'SQL 선언 스키마'}]}));
    process.exitCode=1;
} else { fs.writeFileSync(new URL('../../arguments.json', import.meta.url), JSON.stringify(process.argv)); fs.writeFileSync(new URL('../../selection.txt', import.meta.url), selection ?? 'auto'); console.log('PROGRESS 90 captured local input'); }`
            );
            writeFileSync(
                path.join(tools, 'build.mjs'),
                `import fs from 'node:fs';fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/.keeperd-build.json',JSON.stringify({sourceRevision:null}));`
            );
            mkdirSync(path.join(root, 'dist'));
            writeFileSync(path.join(root, 'dist/index.html'), '<body></body>');
            mkdirSync(path.join(root, '.local-erd'));
            writeFileSync(
                path.join(root, 'dist/.keeperd-build.json'),
                JSON.stringify({ sourceRevision: 'stale-build' })
            );
            const configFile = path.join(root, '.local-erd/config.json');
            writeFileSync(configFile, JSON.stringify({}));
            const repo = path.join(root, 'backend');
            mkdirSync(repo);
            const git = (...args) =>
                execFileSync('git', ['-C', repo, ...args], { stdio: 'ignore' });
            git('init', '-b', 'main');
            git('config', 'user.name', 'Test');
            git('config', 'user.email', 'test@example.invalid');
            git(
                'remote',
                'add',
                'origin',
                'https://github.com/example/backend.git'
            );
            writeFileSync(path.join(repo, 'tracked'), 'test');
            git('add', '.');
            git('commit', '-m', 'initial');
            git('branch', 'local-only');
            const wrapperDirectory = path.join(root, 'git-wrapper');
            mkdirSync(wrapperDirectory);
            const gate = path.join(root, 'delay-git');
            const observed = path.join(root, 'git-blocked');
            const realGit = execFileSync('which', ['git'], {
                encoding: 'utf8',
            }).trim();
            const wrapper = path.join(wrapperDirectory, 'git');
            writeFileSync(
                wrapper,
                `#!${process.execPath}
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
if (process.argv.includes('for-each-ref') && fs.existsSync(${JSON.stringify(gate)})) {
    fs.writeFileSync(${JSON.stringify(observed)}, 'blocked');
    while (fs.existsSync(${JSON.stringify(gate)})) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
}
const child = spawnSync(${JSON.stringify(realGit)}, process.argv.slice(2), { stdio: 'inherit' });
process.exit(child.status ?? 1);
`
            );
            chmodSync(wrapper, 0o755);
            child = spawn(process.execPath, [path.join(tools, 'server.mjs')], {
                env: {
                    ...process.env,
                    CI: 'true',
                    LOCAL_ERD_PORT: '0',
                    KEEPERD_STATE_DIR: path.join(root, '.local-erd'),
                    OPENAI_API_KEY: '',
                    ANTHROPIC_API_KEY: '',
                    GEMINI_API_KEY: '',
                    KEEPERD_AI_CLI: '0',
                    PATH: `${wrapperDirectory}${path.delimiter}${process.env.PATH}`,
                },
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            let stderr = '';
            child.stderr.on('data', (chunk) => (stderr += chunk));
            const listeningUrl = await new Promise((resolve, reject) => {
                child.stdout.on('data', (chunk) => {
                    const match = chunk
                        .toString()
                        .match(/http:\/\/localhost:\d+/);
                    if (match) resolve(match[0]);
                });
                child.once('error', reject);
                child.once('exit', () =>
                    reject(
                        new Error(
                            `server exited before listening${stderr ? `: ${stderr}` : ''}`
                        )
                    )
                );
            });
            const base = `http://localhost:${new URL(listeningUrl).port}`;
            const diagnosticStatus = await fetch(`${base}/api/diagnostics`);
            assert.equal(diagnosticStatus.status, 200);
            assert.equal((await diagnosticStatus.json()).enabled, false);
            const diagnosticPost = (input, headers = {}) =>
                fetch(`${base}/api/diagnostics`, {
                    method: 'POST',
                    headers: { 'X-Local-ERD': 'sync', ...headers },
                    body: JSON.stringify(input),
                });
            assert.equal(
                (await diagnosticPost({ action: 'configure', enabled: true }))
                    .status,
                400
            );
            assert.equal(
                (
                    await diagnosticPost(
                        { action: 'configure', enabled: false },
                        { Origin: 'https://foreign.example' }
                    )
                ).status,
                403
            );
            assert.equal(
                (
                    await diagnosticPost({
                        action: 'browser',
                        code: 'BROWSER_ERROR',
                        errorType: 'TypeError',
                        sql: 'private',
                    })
                ).status,
                400
            );
            assert.equal(
                (
                    await diagnosticPost({
                        action: 'browser',
                        code: 'BROWSER_ERROR',
                        errorType: '/Users/private/SECRET_SQL',
                    })
                ).status,
                202
            );
            const diagnosticRecords = await (
                await fetch(`${base}/api/diagnostics`)
            ).json();
            assert.equal(
                diagnosticRecords.records[0].event.tags.error_type,
                'Error'
            );
            assert.equal(
                JSON.stringify(diagnosticRecords).includes('SECRET_SQL'),
                false
            );
            const originalConfig = readFileSync(configFile, 'utf8');
            writeFileSync(configFile, 'PRIVATE_DIAGNOSTIC_TOKEN');
            try {
                assert.equal((await fetch(`${base}/api/context`)).status, 500);
                const records = (
                    await (await fetch(`${base}/api/diagnostics`)).json()
                ).records;
                const event = records.find(
                    ({ event }) => event.tags.code === 'SERVER_REQUEST_FAILED'
                ).event;
                assert.equal(event.contexts.diagnostic.http_status, 500);
                assert.equal(event.exception.values[0].type, 'SyntaxError');
                assert.equal(
                    event.exception.values[0].value,
                    'Invalid JSON input'
                );
                assert.ok(
                    event.exception.values[0].stacktrace.frames.some(
                        (frame) =>
                            frame.filename === 'tools/local-erd/server.mjs'
                    )
                );
                assert.equal(
                    JSON.stringify(records).includes(
                        'PRIVATE_DIAGNOSTIC_TOKEN'
                    ),
                    false
                );
                assert.equal(JSON.stringify(records).includes(root), false);
            } finally {
                writeFileSync(configFile, originalConfig);
            }
            assert.equal(
                (await diagnosticPost({ action: 'clear' })).status,
                200
            );
            // Browser module imports must be served as JavaScript, never the
            // editor HTML fallback, by the actual packaged server route.
            for (const file of [
                'diagnostics-browser.js',
                'layout-package.js',
                'layout-table-picker.js',
                'workspace-selection.js',
            ]) {
                const response = await fetch(`${base}/${file}`);
                assert.equal(response.status, 200);
                assert.match(
                    response.headers.get('content-type'),
                    /javascript/
                );
                assert.equal(
                    await response.text(),
                    readFileSync(new URL(file, import.meta.url), 'utf8')
                );
            }
            // The server is authoritative across independent browser requests.
            assert.equal(
                (await fetch(`${base}/data/%2e%2e%2fkeeperd.sqlite`)).status,
                403
            );
            const workspaceResponse = await fetch(`${base}/api/workspace`);
            assert.equal(workspaceResponse.status, 200);
            const firstWorkspace = await workspaceResponse.json();
            const configSelection = await fetch(
                `${base}/api/workspace?selection=${encodeURIComponent(JSON.stringify({ kind: 'config' }))}`
            );
            assert.equal(configSelection.status, 200);
            const selectedConfig = await configSelection.json();
            assert.equal(selectedConfig.kind, 'selection-v1');
            assert.equal(selectedConfig.revision, firstWorkspace.revision);
            assert.deepEqual(selectedConfig.value, firstWorkspace.config);
            assert.equal(
                (await fetch(`${base}/api/workspace?selection=not-json`))
                    .status,
                400
            );
            assert.equal(
                (await fetch(`${base}/api/workspace?selection=null`)).status,
                400
            );
            const workspaceDiagram = {
                id: 'workspace-test',
                name: 'SQLite ERD',
                databaseType: 'postgresql',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                tables: [],
            };
            const saveWorkspace = (revision) =>
                fetch(`${base}/api/workspace`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Local-ERD': 'sync',
                    },
                    body: JSON.stringify({
                        action: 'addDiagram',
                        revision,
                        params: { diagram: workspaceDiagram },
                    }),
                });
            assert.equal(
                (await saveWorkspace(firstWorkspace.revision)).status,
                200
            );
            const latestRevision = (
                await (await fetch(`${base}/api/workspace`)).json()
            ).revision;
            const receiptResponse = await fetch(`${base}/api/workspace`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Local-ERD': 'sync',
                },
                body: JSON.stringify({
                    revision: latestRevision,
                    response: 'ack-v1',
                    action: 'updateConfig',
                    params: { theme: 'dark' },
                }),
            });
            assert.equal(receiptResponse.status, 200);
            assert.deepEqual(await receiptResponse.json(), {
                kind: 'ack-v1',
                revision: latestRevision + 1,
            });
            assert.equal(
                (await saveWorkspace(firstWorkspace.revision)).status,
                409
            );
            assert.equal(
                (await (await fetch(`${base}/api/workspace`)).json())
                    .diagrams[0].name,
                'SQLite ERD'
            );
            assert.equal(
                (
                    await fetch(`${base}/api/workspace`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: '{}',
                    })
                ).status,
                403
            );
            assert.equal(
                (
                    await fetch(`${base}/api/workspace`, {
                        headers: { Origin: 'https://other.invalid' },
                    })
                ).status,
                403
            );
            // A failed required schema write must still allow reading the last saved ERD.
            const probeDB = new Database(
                path.join(root, '.local-erd/keeperd.sqlite')
            );
            probeDB.exec(
                "CREATE TRIGGER fail_schema_write BEFORE INSERT ON diagrams BEGIN SELECT RAISE(FAIL,'disk full'); END"
            );
            writeFileSync(
                path.join(root, '.local-erd/data/snapshots.json'),
                JSON.stringify({
                    snapshots: [
                        {
                            diagram: {
                                ...workspaceDiagram,
                                name: 'uncommitted schema',
                            },
                            revision: '2',
                        },
                    ],
                })
            );
            const fallbackResponse = await fetch(`${base}/api/workspace`);
            assert.equal(fallbackResponse.status, 200);
            const fallback = await fallbackResponse.json();
            assert.equal(fallback.diagrams[0].name, 'SQLite ERD');
            assert.match(fallback.warning, /기존에 저장된 ERD/);
            assert.equal((await saveWorkspace(fallback.revision)).status, 500);
            probeDB.exec('DROP TRIGGER fail_schema_write');
            probeDB.close();
            writeFileSync(
                path.join(root, '.local-erd/data/snapshots.json'),
                JSON.stringify({ snapshots: [] })
            );
            const legacyUrl = `http://127.0.0.1:${new URL(listeningUrl).port}`;
            const redirected = await fetch(`${legacyUrl}/?branch=main`, {
                redirect: 'manual',
            });
            assert.equal(redirected.status, 308);
            assert.equal(
                redirected.headers.get('location'),
                `${base}/?branch=main`
            );
            assert.deepEqual(
                JSON.parse(
                    readFileSync(
                        path.join(root, 'dist/.keeperd-build.json'),
                        'utf8'
                    )
                ),
                { sourceRevision: null }
            );
            const post = (body, headers = {}) =>
                fetch(`${base}/api/local/repositories`, {
                    method: 'POST',
                    headers: {
                        'X-Local-ERD': 'sync',
                        'Content-Type': 'application/json',
                        ...headers,
                    },
                    body: JSON.stringify(body),
                });
            const engineModule = await fetch(`${base}/database-engines.js`);
            assert.match(
                engineModule.headers.get('content-type'),
                /javascript/
            );
            assert.match(
                await engineModule.text(),
                /export const databaseEngines/
            );
            const rejected = await post(
                { path: repo },
                { Origin: 'https://evil.invalid' }
            );
            assert.equal(rejected.status, 403);
            assert.deepEqual(await rejected.json(), {
                code: 'REQUEST_ORIGIN_REJECTED',
                error: 'Local ERD 서버와 같은 브라우저 주소에서 요청하세요.',
            });
            const aiConfig = await fetch(`${base}/api/ai/domain-layout`);
            assert.equal(aiConfig.status, 200);
            const aiStatus = await aiConfig.json();
            assert.equal(aiStatus.configured, false);
            assert.equal(typeof aiStatus.model, 'string');
            assert.equal('apiKey' in aiStatus, false);
            assert.equal(
                (
                    await fetch(`${base}/api/ai/domain-layout`, {
                        headers: { Origin: 'https://evil.invalid' },
                    })
                ).status,
                403
            );
            assert.equal(
                (
                    await fetch(`${base}/api/ai/domain-layout`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'X-Local-ERD': 'ai-layout',
                        },
                        body: '{}',
                    })
                ).status,
                400
            );
            assert.equal((await post({ path: 'relative' })).status, 400);
            const response = await post({ path: repo });
            assert.equal(response.status, 200);
            const registeredPayload = await response.json();
            assert.equal(registeredPayload.primaryUrl, null);
            const registered = registeredPayload.repositories[0];
            assert.equal(registered.id, registerLocalRepository(repo).id);
            assert.equal(registered.currentBranch, 'main');
            assert.equal(registered.directoryName, 'backend');
            assert.equal(registered.linkedWorktree, false);
            assert.equal(
                JSON.parse(readFileSync(configFile, 'utf8')).localRepositories
                    .length,
                1
            );
            const branches = await fetch(
                `${base}/api/local/branches?local=${registered.id}`
            ).then((r) => r.json());
            assert.deepEqual(
                branches.branches.map((branch) => branch.name),
                ['local-only', 'main']
            );
            assert.equal(branches.branches[0].remoteStatus, 'unpublished');
            assert.equal(branches.current, 'main');
            // Keep Git blocked until a second API has actually responded. This
            // verifies event-loop isolation without depending on machine speed.
            writeFileSync(gate, 'delay');
            const slowBranches = fetch(
                `${base}/api/local/branches?local=${registered.id}`
            );
            try {
                const deadline = Date.now() + 3000;
                while (!existsSync(observed) && Date.now() < deadline)
                    await new Promise((resolve) => setTimeout(resolve, 10));
                assert.ok(existsSync(observed), 'worker must have entered Git');
                const responsive = await fetch(
                    `${base}/api/workspace?selection=${encodeURIComponent(JSON.stringify({ kind: 'config' }))}`,
                    { signal: AbortSignal.timeout(2000) }
                );
                assert.equal(responsive.status, 200);
                assert.ok(
                    existsSync(gate),
                    'Git is still blocked while workspace responds'
                );
            } finally {
                rmSync(gate, { force: true });
            }
            assert.equal((await slowBranches).status, 200);
            assert.equal(
                (await fetch(`${base}/api/local/branches?local=unknown`))
                    .status,
                400
            );
            const job = await fetch(
                `${base}/api/sync?branch=main&local=${registered.id}&mode=worktree`,
                { method: 'POST', headers: { 'X-Local-ERD': 'sync' } }
            ).then((r) => r.json());
            assert.match(job.diagramId, /^debut-local-/);
            assert.equal(job.source.mode, 'worktree');
            const end = Date.now() + 5000;
            let result;
            do {
                result = await fetch(`${base}/api/sync`).then((r) => r.json());
                if (result.status === 'running')
                    await new Promise((resolve) => setTimeout(resolve, 20));
            } while (result.status === 'running' && Date.now() < end);
            assert.equal(result.status, 'success');
            writeFileSync(path.join(root, 'choice.json'), '{}');
            const submit = (selection = '') =>
                fetch(
                    `${base}/api/sync?branch=main&local=${registered.id}${selection ? `&schema-source=${encodeURIComponent(selection)}` : ''}`,
                    { method: 'POST', headers: { 'X-Local-ERD': 'sync' } }
                );
            const finish = async () => {
                for (let i = 0; i < 100; i++) {
                    const value = await fetch(`${base}/api/sync`).then((r) =>
                        r.json()
                    );
                    if (value.status !== 'running') return value;
                    await new Promise((resolve) => setTimeout(resolve, 20));
                }
                assert.fail('Sync did not finish');
            };
            assert.equal((await submit()).status, 202);
            const ambiguous = await finish();
            assert.equal(ambiguous.status, 'selection-required');
            assert.equal(ambiguous.candidates[0].path, 'api/schema/*.sql');
            assert.equal(
                (await submit(ambiguous.candidates[0].id)).status,
                202
            );
            assert.equal((await finish()).status, 'success');
            assert.equal(
                readFileSync(path.join(root, 'selection.txt'), 'utf8'),
                '--schema-source=sql:atlas-schema:api/schema/'
            );
            assert.equal((await submit('x'.repeat(4097))).status, 400);
            const invalidDatabase = await fetch(
                `${base}/api/sync?branch=main&local=${registered.id}&database=unknown`,
                { method: 'POST', headers: { 'X-Local-ERD': 'sync' } }
            );
            assert.equal(invalidDatabase.status, 400);
            assert.equal(
                (await invalidDatabase.json()).code,
                'DATABASE_TYPE_INVALID'
            );
            writeFileSync(path.join(root, 'database-choice.json'), '{}');
            assert.equal(
                (await submit(ambiguous.candidates[0].id)).status,
                202
            );
            const databaseChoice = await finish();
            assert.equal(databaseChoice.status, 'selection-required');
            assert.equal(databaseChoice.code, 'DATABASE_SELECTION_REQUIRED');
            assert.equal(
                databaseChoice.databaseDetection.evidence[0].path,
                'knexfile.js'
            );
            assert.equal(
                databaseChoice.schemaSelection,
                ambiguous.candidates[0].id
            );
            const engineJob = await fetch(
                `${base}/api/sync?branch=main&local=${registered.id}&database=mysql&schema-source=${encodeURIComponent(ambiguous.candidates[0].id)}`,
                { method: 'POST', headers: { 'X-Local-ERD': 'sync' } }
            );
            assert.equal(engineJob.status, 202);
            assert.equal((await finish()).status, 'success');
            rmSync(path.join(root, 'database-choice.json'));
            writeFileSync(path.join(root, 'database-mismatch.json'), '{}');
            assert.equal(
                (await submit(ambiguous.candidates[0].id)).status,
                202
            );
            const mismatch = await finish();
            assert.equal(mismatch.status, 'selection-required');
            assert.equal(mismatch.code, 'DATABASE_TYPE_MISMATCH');
            assert.deepEqual(mismatch.databaseDetection.engines, [
                'postgresql',
            ]);
            assert.equal(mismatch.schemaSelection, ambiguous.candidates[0].id);
            assert.match(mismatch.message, /MySQL.*PostgreSQL/);
            rmSync(path.join(root, 'database-mismatch.json'));
            writeFileSync(path.join(root, 'cancel.txt'), '');
            assert.equal(
                (await submit(ambiguous.candidates[0].id)).status,
                202
            );
            assert.equal((await finish()).status, 'error');
            assert.equal(
                (await (await fetch(`${base}/api/diagnostics`)).json()).records
                    .length,
                0
            );
            rmSync(path.join(root, 'cancel.txt'));
            assert.ok(
                JSON.parse(
                    readFileSync(path.join(root, 'arguments.json'), 'utf8')
                ).includes('--database=mysql')
            );

            assert.equal(
                (
                    await fetch(
                        `${base}/api/sync?branch=main&local=${registered.id}&mode=bad`,
                        { method: 'POST', headers: { 'X-Local-ERD': 'sync' } }
                    )
                ).status,
                400
            );
            const invalidBranch = await fetch(
                `${base}/api/sync?branch=../invalid`,
                { method: 'POST', headers: { 'X-Local-ERD': 'sync' } }
            );
            assert.equal(invalidBranch.status, 400);
            assert.deepEqual(await invalidBranch.json(), {
                code: 'INVALID_BRANCH',
                error: '브랜치 이름을 확인하세요.',
            });
        } finally {
            if (child && child.exitCode === null) {
                const stopped = once(child, 'exit');
                child.kill();
                await stopped;
            }
            rmSync(root, { recursive: true, force: true });
        }
    }
);
