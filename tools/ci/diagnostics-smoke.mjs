import assert from 'node:assert/strict';
import process from 'node:process';
import {
    mkdtempSync,
    mkdirSync,
    writeFileSync,
    rmSync,
    existsSync,
} from 'node:fs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const bundle = path.resolve(process.argv[2]);
assert.equal(existsSync(path.join(bundle, 'node_modules')), false);
const state = mkdtempSync(path.join(tmpdir(), 'keeperd-diagnostics-smoke-'));
const cli = path.join(bundle, 'bin/keeperd.mjs');
const env = {
    ...process.env,
    KEEPERD_STATE_DIR: state,
    KEEPERD_SENTRY_DSN: '',
    KEEPERD_AI_CLI: '0',
    OPENAI_API_KEY: '',
    ANTHROPIC_API_KEY: '',
    GEMINI_API_KEY: '',
    LOCAL_ERD_PORT: '0',
};
const run = (...args) =>
    execFileSync(process.execPath, [cli, ...args], { env, encoding: 'utf8' });
let child;
const waitForChildExit = () =>
    child.exitCode !== null || child.signalCode !== null
        ? Promise.resolve(true)
        : once(child, 'exit', { signal: AbortSignal.timeout(10000) }).then(
              () => true,
              () => false
          );
try {
    // These modules must resolve from the extracted archive, not source tools
    // or node_modules. Importing does not replay SQL or call an AI provider.
    for (const name of [
        'domain-layout.mjs',
        'schema-replay.mjs',
        'atlas-replay.mjs',
        'flyway-config.mjs',
        'alembic-replay.mjs',
    ])
        await import(pathToFileURL(path.join(bundle, 'tools/local-erd', name)));
    assert.equal(JSON.parse(run('diagnostics', 'status')).enabled, false);
    assert.equal(JSON.parse(run('diagnostics', 'status')).configured, false);
    mkdirSync(path.join(state, 'data'));
    writeFileSync(path.join(state, 'config.json'), '{}');
    writeFileSync(path.join(state, 'data/snapshots.json'), '{"snapshots":[]}');
    const failed = spawnSync(
        process.execPath,
        [cli, 'sync', '--local=PRIVATE_REPOSITORY', '--branch=PRIVATE_BRANCH'],
        { env, encoding: 'utf8' }
    );
    assert.equal(failed.status, 1);
    const exported = run('diagnostics', 'export');
    assert.equal(exported.includes('PRIVATE_REPOSITORY'), false);
    assert.equal(exported.includes('PRIVATE_BRANCH'), false);
    assert.ok(JSON.parse(exported).records.length > 0);
    child = spawn(process.execPath, [cli, 'start', '--no-open'], {
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk).slice(-2000);
    });
    const base = await new Promise((resolve, reject) => {
        const timer = setTimeout(
            () => reject(new Error(`Extracted server timed out: ${stderr}`)),
            10000
        );
        child.once('error', (error) => {
            clearTimeout(timer);
            reject(error);
        });
        child.once('exit', (code) => {
            clearTimeout(timer);
            reject(new Error(`Extracted server exited (${code}): ${stderr}`));
        });
        child.stdout.on('data', (chunk) => {
            const match = String(chunk).match(/http:\/\/localhost:\d+/);
            if (match) {
                clearTimeout(timer);
                resolve(match[0]);
            }
        });
    });
    const module = await fetch(`${base}/diagnostics-browser.js`);
    assert.equal(module.status, 200);
    assert.match(module.headers.get('content-type'), /javascript/);
    const connections = await fetch(`${base}/api/ai/domain-layout`);
    assert.equal(connections.status, 200);
    const catalog = await connections.json();
    assert.equal(catalog.configured, false);
    assert.ok(Array.isArray(catalog.connections));
    assert.ok(catalog.connections.some((c) => c.id === 'openai-api'));
    const home = await (await fetch(base)).text();
    assert.match(
        home,
        /<head><script type="module" src="\/diagnostics-browser\.js"/
    );
    const post = (input, headers = {}) =>
        fetch(`${base}/api/diagnostics`, {
            method: 'POST',
            headers: {
                'X-Local-ERD': 'sync',
                'Content-Type': 'application/json',
                ...headers,
            },
            body: JSON.stringify(input),
        });
    assert.equal(
        (await post({ action: 'configure', enabled: true })).status,
        400
    );
    assert.equal(
        (
            await post(
                { action: 'configure', enabled: false },
                { Origin: 'https://foreign.invalid' }
            )
        ).status,
        403
    );
    assert.equal(
        (
            await post({
                action: 'browser',
                code: 'BROWSER_ERROR',
                errorType: 'TypeError',
            })
        ).status,
        202
    );
    const records = await (await fetch(`${base}/api/diagnostics`)).json();
    assert.equal(records.enabled, false);
    assert.ok(
        records.records.some(
            (record) => record.event.tags.code === 'BROWSER_ERROR'
        )
    );
    assert.ok(records.records.every((record) => record.delivery === 'local'));
    assert.equal((await post({ action: 'clear' })).status, 200);
    assert.equal(JSON.parse(run('diagnostics', 'export')).records.length, 0);
    // Use the public safe-stop protocol so the wrapper and child both exit.
    const exited = waitForChildExit();
    run('stop');
    assert.ok(await exited, 'Extracted CLI did not exit after safe stop.');
    console.log(
        'Extracted diagnostics: CLI, safe error export, browser bootstrap/MIME, API origin/destination guards, persistence, clear and safe stop passed without node_modules or external reporting.'
    );
} finally {
    try {
        if (child?.exitCode === null && child?.signalCode === null) {
            // The child wrapper may still own its server. Ask the same isolated state to stop.
            try {
                run('stop');
            } catch {
                /* Retain the original smoke failure. */
            }
            if (child.exitCode === null && child.signalCode === null) {
                const exited = waitForChildExit();
                child.kill('SIGTERM');
                if (!(await exited)) {
                    const killed = waitForChildExit();
                    child.kill('SIGKILL');
                    if (!(await killed))
                        console.error(
                            'Owned smoke CLI did not exit after termination.'
                        );
                }
            }
        }
    } finally {
        rmSync(state, { recursive: true, force: true });
    }
}
