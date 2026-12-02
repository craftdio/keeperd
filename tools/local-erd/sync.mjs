import { execFileSync } from 'node:child_process';
import {
    readFileSync,
    chmodSync,
    mkdirSync,
    existsSync,
    mkdtempSync,
    writeFileSync,
    rmSync,
} from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createDiagnostics } from './diagnostics.mjs';
import {
    diagramKey,
    repositoryKey,
    repositorySlug,
    canonicalRepository,
    validateBranch,
    mergeSnapshots,
} from './branches.mjs';
import {
    resolveLocalRepository,
    captureLocalSource,
    captureLocalCommit,
    localComparisonBase,
    LocalSourceError,
    selectSchemaSource,
} from './local-source.mjs';
import { findSchemaAdditions } from './schema-diff.js';
import { publishFiles } from './atomic-publish.mjs';
import { stateDirectory } from './state-paths.mjs';
import { acquireStateLock, StateLockError } from './state-lock.mjs';
import { localCommand } from './cli-command.mjs';
import { githubGitEnvironment } from './git-credentials.mjs';
import {
    schemaReplayFingerprint,
    flywayDockerArguments,
    isSchemaInputFile,
    SchemaReplayError,
} from './schema-replay.mjs';
import {
    alembicUpgradeCommand,
    alembicReplayError,
    alembicConfiguration,
    alembicDockerArguments,
    alembicEnvironment,
    alembicHeadRevisions,
    alembicRunnerDockerfile,
} from './alembic-replay.mjs';
import { replayAtlas } from './atlas-replay.mjs';
import { airflowDockerArguments } from './airflow-replay.mjs';
import {
    classifyGitError,
    SyncEnvironmentError,
    runOwnedMigration,
} from './sync-errors.mjs';
import {
    createDatabaseRuntime,
    resolveDatabaseType,
} from './database-replay.mjs';

async function sync(state, diagnostics) {
    const configFile = path.join(state, 'config.json');
    if (!existsSync(configFile))
        throw new Error(
            `KeepERD 전역 설정이 없습니다. 먼저 ${localCommand('init')}을 실행하세요.`
        );
    const config = JSON.parse(readFileSync(configFile, 'utf8'));
    const localArg = process.argv.find((arg) => arg.startsWith('--local='));
    const localId = localArg?.slice(8);
    const localRepo = localArg ? resolveLocalRepository(config, localId) : null;
    const localMode = process.argv.includes('--worktree')
        ? 'worktree'
        : 'commit';
    const remoteCheckArg = process.argv.find((arg) =>
        arg.startsWith('--remote-check=')
    );
    const remoteCheck = remoteCheckArg
        ? JSON.parse(
              Buffer.from(remoteCheckArg.slice(15), 'base64url').toString()
          )
        : null;
    let primaryUrl;
    try {
        primaryUrl = config.repositoryUrl
            ? canonicalRepository(config.repositoryUrl)
            : undefined;
    } catch {
        throw new Error(
            'repositoryUrl은 인증정보가 없는 GitHub HTTPS 저장소 URL이어야 합니다.'
        );
    }
    const requestedRepository =
        process.argv
            .slice(2)
            .find((arg) => arg.startsWith('--repository='))
            ?.slice(13) ?? primaryUrl;
    if (!localRepo && !requestedRepository)
        throw new Error(
            '동기화할 GitHub 저장소가 없습니다. --repository=GitHub_URL을 지정하세요.'
        );
    const repositoryUrl =
        localRepo?.repositoryUrl ?? canonicalRepository(requestedRepository);
    const primary = repositoryUrl === primaryUrl;
    const repo = path.join(
        state,
        'repositories',
        repositoryKey(repositoryUrl),
        'repository'
    );
    const data = path.join(state, 'data');
    const target = path.join(data, 'snapshots.json');
    const previous = existsSync(target)
        ? JSON.parse(readFileSync(target, 'utf8')).snapshots.map(
              (snapshot) => ({
                  ...snapshot,
                  repositoryUrl: snapshot.repositoryUrl ?? primaryUrl,
              })
          )
        : [];
    const run = (cmd, args, input) => {
        try {
            return execFileSync(cmd, args, {
                input,
                encoding: 'utf8',
                maxBuffer: 64 * 1024 * 1024,
                timeout: 120000,
                stdio: ['pipe', 'pipe', 'pipe'],
                env: cmd === 'git' ? githubGitEnvironment() : process.env,
            });
        } catch (error) {
            if (cmd === 'git') throw classifyGitError(error, args);
            if (
                cmd === 'docker' &&
                args[0] === 'network' &&
                args[1] === 'create' &&
                /all predefined address pools/i.test(`${error.stderr ?? ''}`)
            )
                throw new SyncEnvironmentError(
                    'DATABASE_NETWORK_UNAVAILABLE',
                    'Oracle 전용 내부망을 만들 Docker 주소 풀이 부족합니다. 기존 망과 겹치지 않는 사설 /24~ /30 범위를 KEEPERD_ORACLE_SUBNET으로 지정해 서버를 시작하세요.',
                    { cause: error }
                );
            if (
                cmd === 'docker' &&
                (/cannot connect to the docker daemon|is the docker daemon running|command not found|all predefined address pools|network .* not found/i.test(
                    `${error.stderr ?? ''} ${error.message ?? ''}`
                ) ||
                    (args[0] === 'network' && args[1] === 'create'))
            )
                throw new SyncEnvironmentError(
                    'DOCKER_UNAVAILABLE',
                    'Docker 실행 환경을 준비하지 못했습니다. Docker Desktop과 네트워크 상태를 확인하세요.',
                    { cause: error }
                );
            if (
                cmd === 'docker' &&
                args.some(
                    (argument) =>
                        argument.startsWith?.('redgate/flyway:') ||
                        argument.startsWith?.('arigaio/atlas:') ||
                        argument.startsWith?.('apache/airflow:')
                ) &&
                /pull access denied|manifest unknown|tls handshake timeout|i\/o timeout|no such host/i.test(
                    `${error.stderr ?? ''} ${error.message ?? ''}`
                )
            )
                throw new SyncEnvironmentError(
                    'SCHEMA_RUNNER_UNAVAILABLE',
                    '공식 스키마 실행 이미지를 준비하지 못했습니다. Docker 네트워크와 이미지 태그를 확인하세요.',
                    { cause: error }
                );
            throw error;
        }
    };
    const git = (...args) => run('git', ['-C', repo, ...args]);
    const id = (s) => createHash('sha256').update(s).digest('hex').slice(0, 24);
    let container;
    let runtime;
    const runtimes = [];
    const requestedDatabase = process.argv
        .find((arg) => arg.startsWith('--database='))
        ?.slice(11);
    if (requestedDatabase) resolveDatabaseType({}, requestedDatabase);
    const now = new Date().toISOString();
    const epoch = Date.parse(now);
    mkdirSync(data, { recursive: true });
    mkdirSync(path.dirname(repo), { recursive: true });
    if (!localRepo && !existsSync(path.join(repo, '.git')))
        run('git', ['clone', '--', repositoryUrl, repo]);
    if (
        !localRepo &&
        canonicalRepository(git('remote', 'get-url', 'origin').trim()) !==
            repositoryUrl
    )
        throw new Error(
            'KeepERD 캐시의 origin이 요청한 GitHub 저장소와 다릅니다. 해당 캐시 폴더를 확인하세요.'
        );
    const selected = process.argv
        .slice(2)
        .filter((arg) => arg.startsWith('--branch='));
    const branches = selected.length
        ? [...new Set(selected.map((arg) => validateBranch(arg.slice(9))))]
        : ['develop', 'main'];
    diagnostics.note({ stage: 'fetch' });
    if (!localRepo && !process.argv.includes('--offline')) {
        git(
            'fetch',
            'origin',
            ...branches.map((b) => `+refs/heads/${b}:refs/remotes/origin/${b}`)
        );
        for (const candidate of ['develop', 'main'].filter(
            (branch) => !branches.includes(branch)
        )) {
            try {
                git(
                    'fetch',
                    'origin',
                    `+refs/heads/${candidate}:refs/remotes/origin/${candidate}`
                );
            } catch {
                /* A repository does not have to use both conventional bases. */
            }
        }
    }
    const schemaSelectionArg = process.argv
        .find((arg) => arg.startsWith('--schema-source='))
        ?.slice(16);
    const schemaSelection =
        schemaSelectionArg === 'auto' ? undefined : schemaSelectionArg;
    diagnostics.note({ stage: 'discover' });
    const captures = localRepo
        ? new Map(
              branches.map((b) => [
                  b,
                  captureLocalSource(localRepo, b, localMode, schemaSelection),
              ])
          )
        : null;
    const revisions = captures
        ? Object.fromEntries(
              [...captures].map(([branch, input]) => [branch, input.sha])
          )
        : Object.fromEntries(
              branches.map((b) => [
                  b,
                  git(
                      'rev-parse',
                      '--verify',
                      `refs/remotes/origin/${b}^{commit}`
                  ).trim(),
              ])
          );
    const remoteInputs = new Map();
    const remoteCapture = (revision, selection = schemaSelection) => {
        const files = new Map();
        const entries = git('ls-tree', '-rz', revision)
            .split('\0')
            .filter(Boolean);
        for (const entry of entries) {
            const match = /^(\d+) blob ([\da-f]+)\t([\s\S]+)$/.exec(entry);
            if (!match || !isSchemaInputFile(match[3])) continue;
            if (!['100644', '100755'].includes(match[1]))
                throw new SchemaReplayError(
                    'SCHEMA_UNSAFE_PATH',
                    '스키마 입력의 symlink는 지원하지 않습니다.'
                );
            files.set(match[3], git('show', `${revision}:${match[3]}`));
        }
        return {
            sha: revision,
            files,
            schemaSource: selectSchemaSource(files, repositoryUrl, selection),
        };
    };
    // Resolve all inputs before starting Docker, including an unresolved choice.
    if (!captures)
        for (const branch of branches)
            remoteInputs.set(branch, remoteCapture(revisions[branch]));
    const remoteComparisonBase = (branch) => {
        const selectedRef = `refs/remotes/origin/${branch}`;
        const candidates = ['develop', 'main'].filter(
            (candidate) => candidate !== branch
        );
        const matches = [];
        for (const candidate of candidates) {
            const candidateRef = `refs/remotes/origin/${candidate}`;
            try {
                git('rev-parse', '--verify', `${candidateRef}^{commit}`);
                const commit = git(
                    'merge-base',
                    selectedRef,
                    candidateRef
                ).trim();
                if (!commit) continue;
                const distance = Number(
                    git(
                        'rev-list',
                        '--count',
                        `${commit}..${selectedRef}`
                    ).trim()
                );
                matches.push({ branch: candidate, commit, distance });
            } catch {
                /* Missing or unrelated candidates cannot be a comparison base. */
            }
        }
        return matches.sort(
            (a, b) =>
                a.distance - b.distance ||
                candidates.indexOf(a.branch) - candidates.indexOf(b.branch)
        )[0];
    };
    const comparisonBases = new Map(
        branches.map((branch) => [
            branch,
            localRepo
                ? localComparisonBase(localRepo, branch)
                : remoteComparisonBase(branch),
        ])
    );
    diagnostics.note({ stage: 'discover' });
    const snapshots = [];
    // Validate every branch's engine before allocating any container.
    const engineTypes = new Map(
        branches.map((branch) => [
            branch,
            resolveDatabaseType(
                (captures?.get(branch) ?? remoteInputs.get(branch))
                    .schemaSource,
                requestedDatabase
            ),
        ])
    );
    try {
        let alembicImageReady = false;
        const ensureAlembicImage = (profile) => {
            if (alembicImageReady) return;
            try {
                run('docker', ['image', 'inspect', profile.alembicImage]);
            } catch (error) {
                if (error instanceof SyncEnvironmentError) throw error;
                try {
                    run(
                        'docker',
                        ['build', '--tag', profile.alembicImage, '-'],
                        alembicRunnerDockerfile(profile)
                    );
                } catch (error) {
                    if (error instanceof SyncEnvironmentError) throw error;
                    throw new SyncEnvironmentError(
                        'SCHEMA_RUNNER_UNAVAILABLE',
                        'Alembic 실행 이미지를 준비하지 못했습니다. Docker 빌드 네트워크와 Python 이미지 접근을 확인하세요.',
                        { cause: error }
                    );
                }
            }
            alembicImageReady = true;
        };
        const replayDatabase = (database, replayInput, progress) => {
            const { schemaSource } = replayInput;
            if (schemaSource.runner === 'atlas') {
                const workspace = mkdtempSync(path.join(state, 'atlas-'));
                try {
                    progress?.(
                        `Atlas 공식 ${schemaSource.atlas.mode === 'versioned' ? '버전형' : '선언형'} 재현 중`
                    );
                    replayAtlas({
                        source: schemaSource,
                        files: replayInput.files,
                        runtime,
                        database,
                        workspace,
                        run,
                    });
                } finally {
                    rmSync(workspace, { recursive: true, force: true });
                }
                return;
            }
            if (schemaSource.kind === 'airflow-metadata') {
                try {
                    progress?.(
                        `${schemaSource.label} 재현 중 · Airflow ${schemaSource.profile.airflowVersion}`
                    );
                    run(
                        'docker',
                        airflowDockerArguments({
                            profile: schemaSource.profile,
                            container,
                            database,
                        })
                    );
                } catch (error) {
                    if (error instanceof SyncEnvironmentError) throw error;
                    throw new SchemaReplayError(
                        'SCHEMA_REPLAY_FAILED',
                        `Airflow ${schemaSource.profile.airflowVersion} 메타 DB 재현에 실패했습니다. 공식 이미지와 PostgreSQL 호환성을 확인하세요. DAG·수집·Batch는 실행되지 않았고 기존 ERD는 유지됩니다.`,
                        { cause: error }
                    );
                }
                return;
            }
            if (schemaSource.kind === 'alembic') {
                const workspace = mkdtempSync(path.join(state, 'alembic-'));
                try {
                    chmodSync(workspace, 0o755);
                    ensureAlembicImage(schemaSource.profile);
                    for (const file of schemaSource.revisions) {
                        const targetFile = path.join(workspace, file);
                        mkdirSync(path.dirname(targetFile), {
                            recursive: true,
                            mode: 0o755,
                        });
                        writeFileSync(targetFile, replayInput.files.get(file));
                    }
                    writeFileSync(
                        path.join(workspace, 'alembic.ini'),
                        alembicConfiguration()
                    );
                    mkdirSync(path.join(workspace, 'alembic'), {
                        recursive: true,
                        mode: 0o755,
                    });
                    writeFileSync(
                        path.join(workspace, 'alembic/env.py'),
                        alembicEnvironment(schemaSource.profile)
                    );
                    const runAlembic = (command) =>
                        runOwnedMigration({
                            container,
                            runner: 'alembic',
                            run,
                            args: alembicDockerArguments({
                                profile: schemaSource.profile,
                                container,
                                database,
                                workspace,
                                command,
                            }),
                        });
                    const heads = alembicHeadRevisions(runAlembic(['heads']));
                    progress?.(
                        `${schemaSource.label} 재현 중 · revision ${schemaSource.revisions.length}개`
                    );
                    runAlembic(alembicUpgradeCommand(heads));
                } catch (error) {
                    if (
                        error instanceof SyncEnvironmentError ||
                        error instanceof SchemaReplayError
                    )
                        throw error;
                    throw alembicReplayError(error);
                } finally {
                    rmSync(workspace, { recursive: true, force: true });
                }
                return;
            }
            if (schemaSource.kind === 'flyway') {
                const workspace = mkdtempSync(path.join(state, 'flyway-'));
                try {
                    for (const file of schemaSource.files) {
                        const relative = schemaSource.profile.generic
                            ? file
                            : file.slice(schemaSource.prefix.length);
                        const targetFile = path.join(workspace, relative);
                        mkdirSync(path.dirname(targetFile), {
                            recursive: true,
                        });
                        writeFileSync(targetFile, replayInput.files.get(file));
                    }
                    progress?.(
                        `${schemaSource.label} 재현 중 · ${schemaSource.files.length}개`
                    );
                    runOwnedMigration({
                        container,
                        runner: 'flyway',
                        run,
                        args: flywayDockerArguments({
                            profile: schemaSource.profile,
                            network: `container:${container}`,
                            databaseHost: 'localhost',
                            database,
                            migrationDirectory: workspace,
                        }),
                    });
                } catch (error) {
                    if (error instanceof SyncEnvironmentError) throw error;
                    throw new SchemaReplayError(
                        'SCHEMA_REPLAY_FAILED',
                        `${schemaSource.label} 재현에 실패했습니다. 마이그레이션 SQL과 Flyway 설정을 확인하세요. 기존 ERD는 유지됩니다.`,
                        { cause: error }
                    );
                } finally {
                    rmSync(workspace, { recursive: true, force: true });
                }
                return;
            }
            for (const [index, file] of schemaSource.files.entries()) {
                progress?.(
                    `${schemaSource.label} 재현 중 · ${index + 1}/${schemaSource.files.length}`
                );
                try {
                    runtime.execute(database, replayInput.files.get(file));
                } catch (error) {
                    throw new SchemaReplayError(
                        'SCHEMA_REPLAY_FAILED',
                        `${schemaSource.label} ${file} 적용에 실패했습니다. 기존 ERD는 유지됩니다.`,
                        { cause: error }
                    );
                }
            }
        };
        for (const [branchIndex, branch] of branches.entries()) {
            const input = captures?.get(branch);
            if (input && remoteCheck?.commit === input.sha) {
                input.source.remoteStatus = remoteCheck.remoteStatus;
                input.source.checkedAt = remoteCheck.checkedAt;
                if (localMode === 'commit')
                    input.source.notice =
                        remoteCheck.remoteStatus === 'unpublished'
                            ? '원격 GitHub의 같은 이름 브랜치에 반영되지 않은 로컬 변경입니다.'
                            : ['same', 'behind'].includes(
                                    remoteCheck.remoteStatus
                                )
                              ? '확인 시점의 원격 브랜치에 포함된 로컬 커밋입니다.'
                              : input.source.notice;
            }
            const key =
                input?.key ?? diagramKey(repositoryUrl, branch, primaryUrl);
            const namespace = input
                ? `${key}:`
                : primary
                  ? ''
                  : `${repositoryKey(repositoryUrl)}:`;
            const sha = revisions[branch];
            const replayInput = input ?? remoteInputs.get(branch);
            const schemaSource = replayInput.schemaSource;
            const files = schemaSource.files;
            const databaseType = engineTypes.get(branch);
            diagnostics.note({
                stage: 'database-start',
                database: databaseType,
            });
            container = `keeperd-sync-${process.pid}-${randomUUID().slice(0, 8)}`;
            runtime = createDatabaseRuntime({ databaseType, container, run });
            runtimes.push(runtime);
            await runtime.start();
            diagnostics.note({ stage: 'replay' });
            // Keep names portable and independent of branch spelling.
            const database =
                databaseType === 'postgresql'
                    ? key
                    : `keeperd_${id(key).slice(0, 16)}`;
            runtime.createDatabase(database);
            replayDatabase(database, replayInput, (detail) =>
                console.log(
                    `PROGRESS ${Math.round(10 + (80 * branchIndex) / branches.length)} ${branch} ${detail}`
                )
            );
            diagnostics.note({ stage: 'introspect' });
            const raw = runtime.introspect(database);
            const comparisonBase = comparisonBases.get(branch);
            let baseDiagram = null;
            let comparison = comparisonBase
                ? {
                      kind: 'branch-base',
                      branch: comparisonBase.branch,
                      revision: comparisonBase.commit,
                  }
                : {
                      kind: 'unavailable',
                      reason: 'develop/main 공통 기준 커밋을 찾지 못했습니다.',
                  };
            if (comparisonBase) {
                diagnostics.note({ stage: 'compare' });
                try {
                    const baseInput = localRepo
                        ? captureLocalCommit(
                              localRepo,
                              comparisonBase.commit,
                              schemaSource.id
                          )
                        : remoteCapture(
                              comparisonBase.commit,
                              schemaSource.id ?? null
                          );
                    if (
                        resolveDatabaseType(
                            baseInput.schemaSource,
                            requestedDatabase ??
                                (baseInput.schemaSource.databaseDetection
                                    ?.status === 'detected'
                                    ? undefined
                                    : databaseType)
                        ) !== databaseType
                    )
                        throw new Error('Comparison database engine changed');
                    const baseDatabase = `keeperd_${id(database)}_base`;
                    runtime.createDatabase(baseDatabase);
                    replayDatabase(baseDatabase, baseInput);
                    const baseRaw = runtime.introspect(baseDatabase);
                    baseDiagram = {
                        tables: baseRaw.tables.map((table) => ({
                            schema: table.schema,
                            name: table.name,
                            fields: baseRaw.columns
                                .filter((column) => column.oid === table.oid)
                                .map((column) => ({
                                    name: column.name,
                                    type: { name: column.type },
                                    primaryKey: column.pk,
                                    unique: column.unique,
                                    nullable: column.nullable,
                                    increment: column.increment,
                                    default: column.default,
                                })),
                        })),
                    };
                } catch {
                    comparison = {
                        ...comparison,
                        kind: 'unavailable',
                        reason: `${comparisonBase.branch} 공통 기준 스키마를 재현하지 못했습니다.`,
                    };
                }
            }
            const tid = (oid) =>
                id(
                    `${namespace}${branch}:table:${raw.tables.find((t) => t.oid === oid)?.schema}.${raw.tables.find((t) => t.oid === oid)?.name}`
                );
            const fid = (oid, num) =>
                id(
                    `${tid(oid)}:field:${raw.columns.find((c) => c.oid === oid && c.num === num)?.name}`
                );
            const domains = new Map();
            const domainFiles = [...replayInput.files.keys()].filter((f) =>
                f.startsWith('db/schema/')
            );
            for (const file of domainFiles) {
                for (const match of replayInput.files
                    .get(file)
                    .matchAll(
                        /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?([\w".]+)/gi
                    )) {
                    const name = match[1].replaceAll('"', '');
                    domains.set(
                        name.includes('.') ? name : `public.${name}`,
                        path.basename(file, '.sql').replace(/^\d+_/, '')
                    );
                }
            }
            const groups = new Map();
            const palette = [
                '#6366f1',
                '#10b981',
                '#f59e0b',
                '#ec4899',
                '#06b6d4',
                '#8b5cf6',
            ];
            const tables = raw.tables.map((t) => {
                const group = domains.get(`${t.schema}.${t.name}`) ?? t.schema;
                if (!groups.has(group))
                    groups.set(group, { index: groups.size, count: 0 });
                const g = groups.get(group),
                    slot = g.count++;
                return {
                    id: tid(t.oid),
                    name: t.name,
                    schema: t.schema,
                    x: g.index * 900 + (slot % 2) * 400,
                    y: Math.floor(slot / 2) * 1100 + 80,
                    color: palette[g.index % palette.length],
                    isView: ['v', 'm'].includes(t.relkind),
                    isMaterializedView: t.relkind === 'm',
                    createdAt: epoch,
                    width: 337,
                    comments: t.comments,
                    fields: raw.columns
                        .filter((c) => c.oid === t.oid)
                        .map((c) => ({
                            id: fid(t.oid, c.num),
                            name: c.name,
                            type: {
                                id: c.type.replaceAll(' ', '_'),
                                name: c.type,
                            },
                            primaryKey: c.pk,
                            unique: c.unique,
                            nullable: c.nullable,
                            increment: c.increment,
                            default: c.default,
                            comments: c.comments,
                            createdAt: epoch,
                        })),
                    indexes: raw.indexes
                        .filter((i) => i.oid === t.oid)
                        .map((i) => ({
                            id: id(`${tid(t.oid)}:index:${i.name}`),
                            name: i.name,
                            unique: i.unique,
                            isPrimaryKey: i.pk,
                            type: i.type,
                            fieldIds: i.fields
                                .filter((n) => n > 0)
                                .map((n) => fid(t.oid, n)),
                            comments: i.definition,
                            createdAt: epoch,
                        })),
                    checkConstraints: raw.checks
                        .filter((c) => c.oid === t.oid)
                        .map((c) => ({
                            id: id(`${tid(t.oid)}:check:${c.name}`),
                            expression: c.expression,
                            createdAt: epoch,
                        })),
                };
            });
            const areas = [],
                laneY = [0, 0, 0];
            for (const [name, g] of groups) {
                const lane = laneY.indexOf(Math.min(...laneY)),
                    x = lane * 920,
                    y = laneY[lane];
                const areaId = id(`${namespace}${branch}:area:${name}`),
                    heights = [y + 80, y + 80];
                const members = tables.filter(
                    (t) =>
                        (domains.get(`${t.schema}.${t.name}`) ?? t.schema) ===
                        name
                );
                for (const t of members) {
                    const column = heights.indexOf(Math.min(...heights));
                    t.x = x + 35 + column * 420;
                    t.y = heights[column];
                    t.parentAreaId = areaId;
                    heights[column] += 150 + t.fields.length * 36;
                }
                const height = Math.max(...heights) - y + 35;
                areas.push({
                    id: areaId,
                    name,
                    x,
                    y,
                    width: 850,
                    height,
                    color: palette[g.index % palette.length],
                });
                laneY[lane] += height + 100;
            }
            const relationships = raw.foreignKeys.flatMap((k) =>
                k.sources.map((n, i) => ({
                    id: id(`${tid(k.source)}:fk:${k.name}:${i}`),
                    name: k.name,
                    sourceTableId: tid(k.source),
                    targetTableId: tid(k.target),
                    sourceFieldId: fid(k.source, n),
                    targetFieldId: fid(k.target, k.targets[i]),
                    sourceCardinality:
                        raw.columns.find(
                            (c) => c.oid === k.source && c.num === n
                        )?.unique && k.sources.length === 1
                            ? 'one'
                            : 'many',
                    targetCardinality: 'one',
                    createdAt: epoch,
                }))
            );
            const diagram = {
                id: `debut-${key}`,
                name: `${repositorySlug(repositoryUrl)} · ${branch}${input ? ` · 로컬 ${localMode === 'worktree' ? '작업 중' : '커밋'}` : ''}`,
                databaseType,
                createdAt: now,
                updatedAt: now,
                tables,
                relationships,
                areas,
                notes: [],
            };
            for (const rel of relationships)
                if (
                    !tables.some(
                        (t) =>
                            t.id === rel.targetTableId &&
                            t.fields.some((f) => f.id === rel.targetFieldId)
                    )
                )
                    throw new Error('외래키 대상 누락');
            const schemaAdditions = baseDiagram
                ? findSchemaAdditions(baseDiagram, diagram)
                : {
                      newTableIds: [],
                      newFieldIds: [],
                      changedTableIds: [],
                      changedFieldIds: [],
                      removedTables: 0,
                      removedFields: 0,
                      allTablesNew: false,
                  };
            snapshots.push({
                repositoryUrl,
                branch,
                diagram,
                revision: `${sha}:${schemaReplayFingerprint(schemaSource, replayInput.files)}:${databaseType}`,
                ...(requestedDatabase
                    ? { databaseSelection: requestedDatabase }
                    : {}),
                ...(input ? { source: input.source } : {}),
                schemaAdditions: {
                    ...schemaAdditions,
                    comparison,
                },
                ...(schemaSelection
                    ? { schemaSelection: schemaSource.id }
                    : {}),
                schemaSource: {
                    kind: schemaSource.kind,
                    ...(schemaSource.runner
                        ? {
                              runner: schemaSource.runner,
                              mode: schemaSource.atlas?.mode,
                              evidence: schemaSource.evidence,
                          }
                        : {}),
                    databaseType,
                    ...(schemaSource.databaseDetection
                        ? { databaseDetection: schemaSource.databaseDetection }
                        : {}),
                    label: schemaSource.label,
                    path: schemaSource.path,
                    files: files.length,
                },
                migrations:
                    schemaSource.kind === 'alembic'
                        ? schemaSource.revisions.length
                        : ['sql-migrations', 'flyway'].includes(
                                schemaSource.kind
                            )
                          ? files.filter((file) => file.endsWith('.sql')).length
                          : 0,
                tables: tables.length,
                relationships: relationships.length,
            });
            diagnostics.note({ stage: 'cleanup' });
            runtime.stop();
            console.log(
                `${branch}: ${sha.slice(0, 8)}, ${tables.length} tables, ${relationships.length} relationships, ${schemaSource.label} ${files.length} files`
            );
        }
        // Publish only after every requested branch succeeds; retain other branches.
        console.log('PROGRESS 95 다이어그램 저장 중…');
        diagnostics.note({ stage: 'publish' });
        const manifest = JSON.stringify(
            {
                generatedAt: now,
                snapshots: mergeSnapshots(previous, snapshots),
            },
            null,
            2
        );
        publishFiles([
            ...snapshots.map((snapshot) => ({
                target: path.join(
                    data,
                    `${snapshot.diagram.id.replace(/^debut-/, '')}.chartdb.json`
                ),
                content: JSON.stringify(snapshot.diagram, null, 2),
            })),
            {
                target,
                content: manifest,
            },
        ]);
    } finally {
        for (const runtime of runtimes)
            try {
                runtime.stop();
            } catch (error) {
                // Preserve the original failure, and make cleanup failure visible.
                console.error(`임시 DB 정리 확인 필요: ${runtime.container}`);
                diagnostics.record({
                    stage: 'cleanup',
                    code: 'DATABASE_CLEANUP_FAILED',
                    error,
                });
            }
    }
}
if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(`KeepERD schema Sync

Usage: keeperd sync --branch=BRANCH [--repository=GITHUB_URL | --local=LOCAL_ID]

Options:
  --database=ENGINE       Choose postgresql, mysql, mariadb, sqlite,
                          sql_server, cockroachdb, oracle, or clickhouse.
                          Static Atlas, Prisma, Drizzle, Knex and Compose settings
                          take priority, then guarded ChartDB SQL detection.
                          Uncertain inputs require a choice.
  --schema-source=ID      Choose a discovered schema input.
  --worktree              Include working changes from the current local branch.
  --offline               Reuse cached remote Git refs.
  -h, --help              Show this help.

Configured Flyway, Alembic and Airflow runners require PostgreSQL.`);
    process.exit(0);
}
const state = stateDirectory();
const diagnostics = createDiagnostics({ state });
const startedAt = performance.now();
diagnostics.note({ component: 'sync', operation: 'sync', stage: 'validate' });
let stateLock;
try {
    stateLock = acquireStateLock(state, { command: 'sync' });
    await sync(state, diagnostics);
} catch (error) {
    const code =
        error instanceof LocalSourceError ||
        error instanceof SchemaReplayError ||
        error instanceof SyncEnvironmentError
            ? error.code
            : error instanceof StateLockError
              ? 'KEEPERD_ALREADY_RUNNING'
              : 'SYNC_FAILED';
    const diagnostic = [
        'DATABASE_SELECTION_REQUIRED',
        'DATABASE_TYPE_MISMATCH',
    ].includes(code)
        ? { recorded: false }
        : await diagnostics.capture({
              code,
              errorType: error.name,
              error,
              elapsedMs: performance.now() - startedAt,
          });
    console.error(
        JSON.stringify({
            code,
            ...(diagnostic.recorded
                ? { diagnosticEventId: diagnostic.eventId }
                : {}),
            ...(error.candidates ? { candidates: error.candidates } : {}),
            ...(error.databaseDetection
                ? {
                      databaseDetection: error.databaseDetection,
                      schemaSelection: error.schemaSelection,
                  }
                : {}),
            error:
                error instanceof LocalSourceError ||
                error instanceof SchemaReplayError ||
                error instanceof SyncEnvironmentError ||
                error instanceof StateLockError
                    ? error.message
                    : '스키마 재현에 실패했습니다. 선언 스키마 또는 마이그레이션과 실행 환경을 확인하세요. 기존 ERD는 유지됩니다.',
        })
    );
    process.exitCode = 1;
} finally {
    stateLock?.release();
    diagnostics.close();
}
