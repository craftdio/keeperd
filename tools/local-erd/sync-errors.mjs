export class SyncEnvironmentError extends Error {
    constructor(code, message, options) {
        super(message, options);
        this.code = code;
    }
}

export function classifyGitError(error, args) {
    const detail = `${error.stderr ?? ''} ${error.message ?? ''}`;
    if (
        /authentication failed|could not read username|terminal prompts disabled/i.test(
            detail
        )
    )
        return new SyncEnvironmentError(
            'GITHUB_AUTH_REQUIRED',
            'GitHub 인증을 확인하세요. gh auth login 후 다시 시도하세요.',
            { cause: error }
        );
    if (
        /permission denied|repository not found|403|access denied/i.test(detail)
    )
        return new SyncEnvironmentError(
            'GITHUB_PERMISSION_DENIED',
            'GitHub 저장소 접근 권한을 확인하세요.',
            { cause: error }
        );
    if (
        /could not resolve host|failed to connect|connection timed out|network is unreachable/i.test(
            detail
        )
    )
        return new SyncEnvironmentError(
            'GITHUB_NETWORK_FAILED',
            'GitHub 네트워크 연결에 실패했습니다. 인터넷과 프록시 설정을 확인하세요.',
            { cause: error }
        );
    if (
        /couldn.t find remote ref|unknown revision|not a valid object name|needed a single revision/i.test(
            detail
        ) ||
        args.includes('rev-parse')
    )
        return new SyncEnvironmentError(
            'GIT_BRANCH_NOT_FOUND',
            '선택한 Git 브랜치 또는 커밋을 찾을 수 없습니다. 브랜치 목록을 새로고침하세요.',
            { cause: error }
        );
    return new SyncEnvironmentError(
        'GIT_OPERATION_FAILED',
        'Git 저장소를 읽지 못했습니다. 저장소 상태와 원격 설정을 확인하세요.',
        { cause: error }
    );
}

// Docker's client timing out does not guarantee its server-side runner stopped.
export function runOwnedMigration({ container, runner, args, run }) {
    const name = `${container}-${runner}`;
    const nameIndex = args.indexOf('--name');
    if (args[0] !== 'run' || (nameIndex >= 0 && args[nameIndex + 1] !== name))
        throw new Error('Invalid owned migration invocation');
    const command =
        nameIndex >= 0 ? args : ['run', '--name', name, ...args.slice(1)];
    try {
        return run('docker', command);
    } catch (error) {
        try {
            run('docker', ['rm', '-f', name]);
        } catch {
            /* Already removed, or Docker unavailable. Keep the original failure. */
        }
        if (error.code === 'ETIMEDOUT')
            throw new SyncEnvironmentError(
                'SCHEMA_REPLAY_TIMEOUT',
                '스키마 실행 제한 시간(120초)을 초과했습니다. 이미지 다운로드·Docker 상태·오래 걸리는 SQL을 확인하세요. 소유한 임시 실행기에 종료를 요청했고 기존 ERD는 유지됩니다.',
                { cause: error }
            );
        throw error;
    }
}
