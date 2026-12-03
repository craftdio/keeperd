#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { assertNodeRuntime } from '../tools/local-erd/node-runtime.mjs';
import { readKeeperdVersion } from '../tools/local-erd/keeperd-version.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const commands = Object.freeze({
    init: 'tools/local-erd/init.mjs',
    start: 'tools/local-erd/server.mjs',
    stop: 'tools/local-erd/stop.mjs',
    sync: 'tools/local-erd/sync.mjs',
    diagnostics: 'tools/local-erd/diagnostics-cli.mjs',
});

export const help = `KeepERD local ERD CLI

Usage:
  keeperd <command> [options]

Commands:
  init    Prepare KeepERD user state and the local app build
  start   Start the local KeepERD server
  stop    Safely stop the local KeepERD server
  sync    Sync a repository branch into a local ERD
  diagnostics  Inspect automatic error reporting and sanitized local records

Options:
  -v, --version  Print the KeepERD version
  -h, --help     Print this help

Run \`keeperd <command> --help\` for command-specific options.`;

export function commandScript(command) {
    const relativePath = commands[command];
    return relativePath ? path.join(root, relativePath) : undefined;
}

async function reportFailure(command, code, commandToken, error) {
    if (!['init', 'start', 'sync'].includes(command)) return;
    try {
        const { createDiagnostics } =
            await import('../tools/local-erd/diagnostics.mjs');
        const reporter = createDiagnostics();
        try {
            const receipt = reporter.takeReceipt(commandToken);
            if (code !== 'PROCESS_SIGNAL' && receipt) {
                if (receipt.fatal) await reporter.capture(receipt.failure);
                return;
            }
            await reporter.capture({
                component: 'cli',
                operation: command,
                stage: 'startup',
                code,
                error,
            });
        } finally {
            reporter.close();
        }
    } catch {
        /* Diagnostics never replace the original CLI outcome. */
    }
}

function run(script, args) {
    return new Promise((resolve, reject) => {
        const commandToken = randomUUID().replaceAll('-', '');
        const child = spawn(process.execPath, [script, ...args], {
            cwd: root,
            env: {
                ...process.env,
                KEEPERD_CLI: '1',
                KEEPERD_DIAGNOSTICS_COMMAND: commandToken,
            },
            stdio: 'inherit',
        });
        child.once('error', reject);
        child.once('exit', (code, signal) =>
            resolve({ code, signal, commandToken })
        );
    });
}

export async function main(args = process.argv.slice(2)) {
    const [command, ...commandArgs] = args;
    if (!command || command === '--help' || command === '-h') {
        console.log(help);
        return 0;
    }
    if (command === '--version' || command === '-v') {
        try {
            console.log(`KeepERD ${readKeeperdVersion(root)}`);
            return 0;
        } catch (error) {
            console.error(
                `keeperd version could not be read: ${error.message}`
            );
            return 1;
        }
    }
    const script = commandScript(command);
    if (!script) {
        console.error(`Unknown keeperd command: ${command}\n\n${help}`);
        return 1;
    }
    try {
        assertNodeRuntime();
        const { code, signal, commandToken } = await run(script, commandArgs);
        if (signal) {
            console.error(`keeperd ${command} stopped by ${signal}.`);
            if (!['SIGINT', 'SIGTERM'].includes(signal))
                await reportFailure(command, 'PROCESS_SIGNAL', commandToken);
            return 1;
        }
        if (code && ['init', 'start', 'sync'].includes(command))
            await reportFailure(
                command,
                {
                    init: 'INIT_FAILED',
                    start: 'SERVER_START_FAILED',
                    sync: 'SYNC_PROCESS_FAILED',
                }[command],
                commandToken
            );
        return code ?? 1;
    } catch (error) {
        console.error(`keeperd ${command} could not start: ${error.message}`);
        await reportFailure(command, 'CLI_START_FAILED', undefined, error);
        return 1;
    }
}

function isDirectInvocation() {
    try {
        return (
            process.argv[1] &&
            realpathSync(process.argv[1]) ===
                realpathSync(fileURLToPath(import.meta.url))
        );
    } catch {
        return false;
    }
}

if (isDirectInvocation()) {
    main().then((code) => {
        process.exitCode = code;
    });
}
