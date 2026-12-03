import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
    mkdtempSync,
    mkdirSync,
    writeFileSync,
    readFileSync,
    readdirSync,
    copyFileSync,
    rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

test(
    'init selects SQLite for a fresh SQL-only repository and reapplies an explicit engine on reinit',
    {
        skip: process.env.KEEPERD_GIT_DATABASE_TEST !== '1',
        timeout: 180000,
    },
    () => {
        const root = mkdtempSync(path.join(tmpdir(), 'keeperd-init-database-'));
        try {
            const repo = path.join(root, 'repo');
            const app = path.join(root, 'app');
            const tools = path.join(app, 'tools/local-erd');
            const state = path.join(root, 'state');
            mkdirSync(repo);
            mkdirSync(tools, { recursive: true });
            mkdirSync(path.join(app, 'src/lib/data/sql-import'), {
                recursive: true,
            });
            copyFileSync(
                new URL(
                    '../../src/lib/data/sql-import/sql-dialect.js',
                    import.meta.url
                ),
                path.join(app, 'src/lib/data/sql-import/sql-dialect.js')
            );
            mkdirSync(path.join(app, 'dist'));
            writeFileSync(
                path.join(app, 'package.json'),
                JSON.stringify({ type: 'module' })
            );
            writeFileSync(
                path.join(app, 'dist/index.html'),
                '<html>bundled build</html>'
            );
            writeFileSync(
                path.join(app, 'dist/.keeperd-build.json'),
                JSON.stringify({ sourceRevision: null })
            );
            const source = fileURLToPath(new URL('.', import.meta.url));
            for (const name of readdirSync(source))
                if (
                    /\.(?:mjs|js|sql)$/.test(name) &&
                    !name.includes('.test.') &&
                    name !== 'generate-metadata-queries.mjs'
                )
                    copyFileSync(
                        path.join(source, name),
                        path.join(tools, name)
                    );
            const git = (...args) =>
                execFileSync('git', ['-C', repo, ...args], {
                    encoding: 'utf8',
                    stdio: 'pipe',
                });
            git('init', '-b', 'main');
            git('config', 'user.name', 'Test');
            git('config', 'user.email', 'test@example.invalid');
            git(
                'remote',
                'add',
                'origin',
                'https://github.com/example/init-database.git'
            );
            writeFileSync(
                path.join(repo, 'schema.sql'),
                'CREATE TABLE users(id INTEGER PRIMARY KEY AUTOINCREMENT);'
            );
            git('add', '.');
            git('commit', '-m', 'SQLite schema');
            const run = () =>
                spawnSync(
                    process.execPath,
                    [
                        path.join(tools, 'init.mjs'),
                        `--local=${repo}`,
                        '--branch=main',
                        '--database=sqlite',
                    ],
                    {
                        cwd: app,
                        encoding: 'utf8',
                        timeout: 90000,
                        env: { ...process.env, KEEPERD_STATE_DIR: state },
                    }
                );
            let result = run();
            assert.equal(result.status, 0, result.stderr);
            const manifest = path.join(state, 'data/snapshots.json');
            let saved = JSON.parse(readFileSync(manifest, 'utf8'));
            assert.equal(saved.snapshots[0].diagram.databaseType, 'sqlite');
            assert.equal(saved.snapshots[0].databaseSelection, 'sqlite');
            saved.snapshots[0].diagram.databaseType = 'postgresql';
            writeFileSync(manifest, JSON.stringify(saved));
            result = run();
            assert.equal(result.status, 0, result.stderr);
            assert.equal(
                JSON.parse(readFileSync(manifest, 'utf8')).snapshots[0].diagram
                    .databaseType,
                'sqlite'
            );
            assert.match(result.stdout, /최초 스키마 생성/);
            assert.equal(git('status', '--porcelain'), '');
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    }
);
