import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SyncEnvironmentError, runOwnedMigration } from './sync-errors.mjs';
import { SchemaReplayError } from './schema-replay.mjs';

export const atlasImage =
    'arigaio/atlas:1.3.2@sha256:1e4fe2e242281555f8fc41a95f09b94ccd47f85ee3a6bc1e808e1e48d27e4b39';

export function atlasDockerArguments({ container, workspace, command }) {
    return [
        'run',
        '--rm',
        '--name',
        `${container}-atlas`,
        '--network',
        `container:${container}`,
        '--memory=512m',
        '--cpus=1',
        '--pids-limit=128',
        '--read-only',
        '--user',
        '1000:1000',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges',
        '--tmpfs',
        '/tmp:rw,noexec,nosuid,size=64m',
        '-e',
        'HOME=/tmp',
        '--workdir',
        '/workspace',
        '--mount',
        `type=bind,src=${workspace},dst=/workspace,readonly`,
        atlasImage,
        ...command,
        '--config',
        'file:///workspace/.keeperd-runner.hcl',
    ];
}

export const atlasDevDatabaseName = (database) =>
    `keeperd_atlas_dev_${createHash('sha256').update(database).digest('hex').slice(0, 24)}`;

export function replayAtlas({
    source,
    files,
    runtime,
    database,
    workspace,
    run,
}) {
    chmodSync(workspace, 0o755);
    for (const file of source.files) {
        if (
            path.posix.isAbsolute(file) ||
            file
                .split('/')
                .some((part) => !part || part === '..' || part === '.') ||
            file.includes('\\')
        )
            throw new SchemaReplayError(
                'SCHEMA_UNSAFE_PATH',
                'Atlas 입력은 저장소 내부의 일반 파일이어야 합니다.'
            );
        const target = path.join(workspace, file);
        mkdirSync(path.dirname(target), { recursive: true, mode: 0o755 });
        let directory = workspace;
        for (const part of file.split('/').slice(0, -1)) {
            directory = path.join(directory, part);
            chmodSync(directory, 0o755);
        }
        writeFileSync(target, files.get(file), { mode: 0o644 });
        chmodSync(target, 0o644);
    }
    // Never evaluate the repository's env, URLs, external providers or hooks.
    writeFileSync(
        path.join(workspace, '.keeperd-runner.hcl'),
        '// KeepERD isolated replay\n',
        { mode: 0o644 }
    );
    chmodSync(path.join(workspace, '.keeperd-runner.hcl'), 0o644);
    const invoke = (command) =>
        runOwnedMigration({
            container: runtime.container,
            runner: 'atlas',
            run,
            args: atlasDockerArguments({
                container: runtime.container,
                workspace,
                command,
            }),
        });
    const url = runtime.connectionUrl(database);
    try {
        if (source.atlas.mode === 'versioned') {
            const dir = `file:///workspace/${source.atlas.targets[0]}`;
            invoke(['migrate', 'validate', '--dir', dir]);
            invoke(['migrate', 'apply', '--dir', dir, '--url', url]);
        } else {
            const dev = atlasDevDatabaseName(database);
            runtime.createDatabase(dev);
            invoke([
                'schema',
                'apply',
                '--url',
                url,
                '--dev-url',
                runtime.connectionUrl(dev),
                ...source.atlas.targets.flatMap((target) => [
                    '--to',
                    `file:///workspace/${target}`,
                ]),
                '--auto-approve',
            ]);
        }
    } catch (error) {
        if (error instanceof SyncEnvironmentError) throw error;
        const detail = `${error.stderr ?? ''}`;
        const auth =
            /logged-in users only|Use ['"]atlas login['"]|Atlas Pro.*required/i.test(
                detail
            );
        const checksum = /checksum|atlas\.sum|checksum mismatch/i.test(detail);
        throw new SchemaReplayError(
            auth
                ? 'SCHEMA_RUNNER_AUTH_REQUIRED'
                : checksum
                  ? 'SCHEMA_CHECKSUM_MISMATCH'
                  : 'SCHEMA_REPLAY_FAILED',
            auth
                ? '이 Atlas 입력은 로그인 전용 기능을 포함합니다. 격리 실행기에는 Atlas 인증을 전달하지 않습니다. 입력 방식 변경에서 버전형 이력을 선택하세요. 기존 ERD는 유지됩니다.'
                : checksum
                  ? 'Atlas 마이그레이션 checksum이 일치하지 않습니다. 저장소의 atlas.sum과 SQL 이력을 확인하세요. 기존 ERD는 유지됩니다.'
                  : '공식 Atlas 재현에 실패했습니다. 마이그레이션 의존성·DB 호환성·Atlas 기능 지원을 확인하세요. 기존 ERD는 유지됩니다.',
            { cause: error }
        );
    }
}
