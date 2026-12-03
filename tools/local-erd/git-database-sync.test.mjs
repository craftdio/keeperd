import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
    mkdtempSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
    rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerLocalRepository } from './local-source.mjs';

test(
    'SQLite Git Sync detects SQL through the shared ChartDB detector, captures dirty SQL, compares the common base and preserves snapshots on failure',
    {
        skip: process.env.KEEPERD_GIT_DATABASE_TEST !== '1',
        timeout: 180000,
    },
    () => {
        const root = mkdtempSync(path.join(tmpdir(), 'keeperd-git-database-'));
        try {
            const repo = path.join(root, 'repo'),
                state = path.join(root, 'state');
            mkdirSync(path.join(repo, 'db/schema'), { recursive: true });
            mkdirSync(state);
            const git = (...args) =>
                execFileSync('git', ['-C', repo, ...args], {
                    encoding: 'utf8',
                    stdio: 'pipe',
                });
            const schema = path.join(repo, 'db/schema/users.sql');
            git('init', '-b', 'main');
            git('config', 'user.name', 'Test');
            git('config', 'user.email', 'test@example.invalid');
            git(
                'remote',
                'add',
                'origin',
                'https://github.com/example/database.git'
            );
            writeFileSync(
                schema,
                'CREATE TABLE users(id INTEGER PRIMARY KEY);'
            );
            git('add', '.');
            git('commit', '-m', 'base');
            git('checkout', '-b', 'feat/fields');
            writeFileSync(
                schema,
                `PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY, name varchar(80) DEFAULT 'hello "world"');`
            );
            git('add', '.');
            git('commit', '-m', 'field');
            const local = registerLocalRepository(repo);
            writeFileSync(
                path.join(state, 'config.json'),
                JSON.stringify({ localRepositories: [local] })
            );
            const run = (...args) =>
                spawnSync(
                    process.execPath,
                    [
                        fileURLToPath(new URL('sync.mjs', import.meta.url)),
                        `--local=${local.id}`,
                        '--branch=feat/fields',
                        ...args,
                    ],
                    {
                        cwd: root,
                        encoding: 'utf8',
                        timeout: 90000,
                        env: { ...process.env, KEEPERD_STATE_DIR: state },
                    }
                );
            const before = git('status', '--porcelain');
            let result = run();
            assert.equal(result.status, 0, result.stderr);
            const manifest = path.join(state, 'data/snapshots.json');
            let snapshots = JSON.parse(
                readFileSync(manifest, 'utf8')
            ).snapshots;
            const snapshot = snapshots[0];
            assert.equal(snapshot.diagram.databaseType, 'sqlite');
            assert.equal(snapshot.databaseSelection, undefined);
            assert.equal(
                snapshot.schemaSource.databaseDetection.status,
                'detected'
            );
            assert.equal(
                snapshot.schemaAdditions.comparison.kind,
                'branch-base'
            );
            assert.deepEqual(snapshot.schemaAdditions.newFieldIds, [
                snapshot.diagram.tables[0].fields[1].id,
            ]);
            assert.match(
                snapshot.diagram.tables[0].fields[1].default,
                /hello "world"/
            );
            assert.equal(
                snapshot.diagram.tables[0].fields[1].type.name,
                'varchar(80)'
            );
            assert.equal(git('status', '--porcelain'), before);
            writeFileSync(
                schema,
                'PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY, dirty text);'
            );
            result = run('--worktree');
            assert.equal(result.status, 0, result.stderr);
            snapshots = JSON.parse(readFileSync(manifest, 'utf8')).snapshots;
            assert.equal(snapshots.length, 2);
            assert.equal(
                snapshots.find((s) => s.source.mode === 'worktree').diagram
                    .tables[0].fields[1].name,
                'dirty'
            );
            const saved = readFileSync(manifest, 'utf8');
            writeFileSync(
                schema,
                'PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); INVALID SQL;'
            );
            result = run('--worktree');
            assert.equal(result.status, 1);
            assert.match(result.stderr, /SCHEMA_REPLAY_FAILED/);
            assert.equal(readFileSync(manifest, 'utf8'), saved);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    }
);
