import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyGitError, runOwnedMigration } from './sync-errors.mjs';

test('classifies GitHub auth, permission, network, branch, and generic failures', () => {
    const classify = (stderr, args = ['fetch']) =>
        classifyGitError({ stderr }, args).code;
    assert.equal(classify('Authentication failed'), 'GITHUB_AUTH_REQUIRED');
    assert.equal(classify('repository not found'), 'GITHUB_PERMISSION_DENIED');
    assert.equal(classify('Could not resolve host'), 'GITHUB_NETWORK_FAILED');
    assert.equal(
        classify("couldn't find remote ref feature", ['fetch']),
        'GIT_BRANCH_NOT_FOUND'
    );
    assert.equal(classify('unexpected failure'), 'GIT_OPERATION_FAILED');
});

test('migration timeout cleans only its named runner and preserves the actionable failure', () => {
    for (const runner of ['atlas', 'flyway', 'alembic']) {
        const failure = Object.assign(new Error('private subprocess detail'), {
            code: 'ETIMEDOUT',
        });
        const commands = [];
        assert.throws(
            () =>
                runOwnedMigration({
                    container: 'owned-db',
                    runner,
                    args: ['run', '--rm', 'image', 'migrate'],
                    run: (cmd, args) => {
                        commands.push([cmd, args]);
                        throw failure;
                    },
                }),
            (error) =>
                error.code === 'SCHEMA_REPLAY_TIMEOUT' &&
                error.cause === failure &&
                /이미지 다운로드/.test(error.message) &&
                !error.message.includes('private subprocess detail')
        );
        assert.deepEqual(commands[0][1].slice(0, 3), [
            'run',
            '--name',
            `owned-db-${runner}`,
        ]);
        assert.deepEqual(commands[1], [
            'docker',
            ['rm', '-f', `owned-db-${runner}`],
        ]);
    }
});
