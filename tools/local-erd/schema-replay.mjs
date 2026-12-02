import { createHash } from 'node:crypto';
import {
    flywaySources,
    isFlywayConfig,
    isIncidentalMigrationConfig,
} from './flyway-config.mjs';
import { databaseTypeFromUrl } from './database-engines.js';
import {
    databaseConfigPaths,
    detectDatabase,
    isDatabaseConfigFile,
} from './database-detection.mjs';

// Git pathspecs collect only potential schema inputs, at any repository depth.
export const schemaInputPaths = [
    ...databaseConfigPaths,
    '*.sql',
    '*.hcl',
    ...['java', 'kotlin'].flatMap((language) =>
        ['java', 'kt'].flatMap((extension) =>
            ['V*__*', 'R__*'].map(
                (name) =>
                    `:(glob)**/src/main/${language}/**/${name}.${extension}`
            )
        )
    ),
    '**/atlas.sum',
    'atlas.sum',
    '**/flyway.conf',
    '**/flyway.toml',
    'flyway.conf',
    'flyway.toml',
    ':(glob)**/application*.yml',
    ':(glob)**/application*.yaml',
    'alembic.ini',
    '*/alembic/versions/*.py',
    'alembic/versions/*.py',
    '*/alembic/env.py',
    'alembic/env.py',
    'Dockerfile',
    'docker-compose.yml',
    '.env.example',
];

export function isSchemaInputFile(name) {
    if (
        isIncidentalMigrationConfig(name) &&
        (isFlywayConfig(name) || /(?:^|\/)application[^/]*\.ya?ml$/.test(name))
    )
        return false;
    return (
        !ignoredSchemaPath.test(name) &&
        (isDatabaseConfigFile(name) ||
            isFlywayConfig(name) ||
            /(?:^|\/)application(?:-[A-Za-z0-9_-]+)?\.ya?ml$/.test(name) ||
            /(?:^|\/)atlas\.sum$/.test(name) ||
            /\.(?:sql|hcl)$/.test(name) ||
            /(?:^|\/)src\/main\/(?:java|kotlin)\/(?:[^/]+\/)*(?:V[^/]*__|R__)[^/]*\.(?:java|kt)$/.test(
                name
            ) ||
            /(?:^|\/)(?:alembic\.ini|Dockerfile|docker-compose\.yml|\.env\.example)$/.test(
                name
            ) ||
            /(?:^|\/)alembic\/(?:env\.py|versions\/[^/]+\.py)$/.test(name))
    );
}

export const supportedSchemaMethods = [
    'Atlas 설정의 정적 SQL 참조 (atlas.hcl의 src / schema.src / migration.dir)',
    'SQL 자동 탐색 (임의 경로의 선언 스키마·순차 마이그레이션)',
    'Atlas 선언 SQL (db/schema/*.sql)',
    'debut 순차 SQL (db/migration/*.sql)',
    '설정된 Flyway SQL (src/main/resources/db/migration/{V,R}*.sql)',
    '설정된 Alembic revision (alembic/versions/*.py)',
    '설정된 Airflow 메타 DB (Dockerfile의 고정 버전)',
];

const supportMessage = `현재 지원 방식: ${supportedSchemaMethods.join(', ')}`;

export class SchemaReplayError extends Error {
    constructor(code, message, options) {
        super(
            [
                'SCHEMA_SELECTION_REQUIRED',
                'SCHEMA_REPLAY_FAILED',
                'SCHEMA_REPLAY_TIMEOUT',
                'SCHEMA_RUNNER_AUTH_REQUIRED',
                'SCHEMA_CHECKSUM_MISMATCH',
                'SCHEMA_DEPENDENCY_MISSING',
                'SCHEMA_RUNNER_UNSUPPORTED',
                'SCHEMA_CONFIGURATION_MISSING',
                'DATABASE_TYPE_MISMATCH',
                'DATABASE_SELECTION_REQUIRED',
                'DATABASE_TYPE_INVALID',
            ].includes(code)
                ? message
                : `${message} ${supportMessage}`,
            options
        );
        this.code = code;
    }
}

const flywayProfiles = new Map([
    [
        'https://github.com/nangmanazit/myhouse-agent-backend.git',
        {
            postgresImage: 'postgres:17-alpine',
            flywayImage: 'redgate/flyway:11.7.2-alpine',
            location: 'src/main/resources/db/migration',
            schemas: ['myhouse_agent'],
            defaultSchema: 'myhouse_agent',
            initSql: 'CREATE SCHEMA IF NOT EXISTS myhouse_agent',
        },
    ],
    [
        'https://github.com/nangmanazit/nangmanazit-data-batch.git',
        {
            postgresImage: 'postgres:17-alpine',
            flywayImage: 'redgate/flyway:11.7.2-alpine',
            location: 'src/main/resources/db/migration',
            schemas: ['public'],
            defaultSchema: 'public',
        },
    ],
]);

const alembicProfiles = new Map([
    [
        'https://github.com/nangmanazit/myhouse-backend.git',
        {
            postgresImage: 'postgres:17-alpine',
            pythonImage:
                'python:3.14-slim@sha256:a7fb1e634c4a578f9e0bd6327f11a3cde11b7a9395f48e24360c0988bcc5c2bc',
            alembicImage: 'keeperd-alembic:1.18.4-python3.14',
            alembicVersion: '1.18.4',
            sqlalchemyVersion: '2.0.51',
            psycopgVersion: '2.9.12',
            location: 'alembic/versions',
            config: 'alembic.ini',
            environment: 'alembic/env.py',
            schema: 'myhouse',
        },
    ],
]);

const airflowProfiles = new Map([
    [
        'https://github.com/nangmanazit/nangmanazit-data-airflow.git',
        {
            files: ['Dockerfile', 'docker-compose.yml', '.env.example'],
            supportedVersions: new Map([['3.3.1', ['3.12']]]),
            authManager:
                'airflow.providers.fab.auth_manager.fab_auth_manager.FabAuthManager',
        },
    ],
]);

const normalizedRepository = (url = '') =>
    url
        .trim()
        .replace(/\/$/, '')
        .toLowerCase()
        .replace(/\.git$/, '') + '.git';

export function flywayProfile(repositoryUrl) {
    const profile = flywayProfiles.get(normalizedRepository(repositoryUrl));
    return profile ? structuredClone(profile) : null;
}

export function alembicProfile(repositoryUrl) {
    const profile = alembicProfiles.get(normalizedRepository(repositoryUrl));
    return profile ? structuredClone(profile) : null;
}

export function airflowProfile(repositoryUrl) {
    const profile = airflowProfiles.get(normalizedRepository(repositoryUrl));
    return profile ? structuredClone(profile) : null;
}

const requiredMatch = (contents, pattern, description, repositoryUrl) => {
    const match = pattern.exec(contents ?? '');
    if (!match)
        throw new SchemaReplayError(
            'SCHEMA_CONFIGURATION_MISSING',
            `${repositoryUrl}에서 ${description}을 찾지 못했습니다.`
        );
    return match[1];
};

export function resolveAirflowConfiguration(input, repositoryUrl, profile) {
    const dockerfile = input.get('Dockerfile');
    const compose = input.get('docker-compose.yml');
    const environment = input.get('.env.example');
    const airflowVersion = requiredMatch(
        dockerfile,
        /^ARG AIRFLOW_VERSION=([^\s#]+)$/m,
        'Dockerfile의 고정 AIRFLOW_VERSION',
        repositoryUrl
    );
    const pythonVersion = requiredMatch(
        dockerfile,
        /^ARG PYTHON_VERSION=([^\s#]+)$/m,
        'Dockerfile의 고정 PYTHON_VERSION',
        repositoryUrl
    );
    if (
        !new RegExp(
            `^FROM apache/airflow:\\$\\{AIRFLOW_VERSION\\}-python\\$\\{PYTHON_VERSION\\}(?:\\s|$)`,
            'm'
        ).test(dockerfile)
    )
        throw new SchemaReplayError(
            'SCHEMA_CONFIGURATION_MISSING',
            `${repositoryUrl}의 Dockerfile이 고정 Airflow/Python 인수로 공식 이미지를 선택하지 않습니다.`
        );
    const composeAirflowVersion = requiredMatch(
        compose,
        /AIRFLOW_VERSION:\s*\$\{AIRFLOW_VERSION:-([^}\s]+)\}/,
        'docker-compose.yml의 AIRFLOW_VERSION 기본값',
        repositoryUrl
    );
    const composePythonVersion = requiredMatch(
        compose,
        /PYTHON_VERSION:\s*\$\{PYTHON_VERSION:-([^}\s]+)\}/,
        'docker-compose.yml의 PYTHON_VERSION 기본값',
        repositoryUrl
    );
    const authManager = requiredMatch(
        compose,
        /AIRFLOW__CORE__AUTH_MANAGER:\s*([^\s#]+)/,
        'docker-compose.yml의 Airflow auth manager',
        repositoryUrl
    );
    const envAirflowVersion = requiredMatch(
        environment,
        /^AIRFLOW_VERSION=([^\s#]+)$/m,
        '.env.example의 AIRFLOW_VERSION',
        repositoryUrl
    );
    const envPythonVersion = requiredMatch(
        environment,
        /^PYTHON_VERSION=([^\s#]+)$/m,
        '.env.example의 PYTHON_VERSION',
        repositoryUrl
    );
    const supportedPython = profile.supportedVersions.get(airflowVersion);
    if (
        !supportedPython?.includes(pythonVersion) ||
        [composeAirflowVersion, envAirflowVersion].some(
            (version) => version !== airflowVersion
        ) ||
        [composePythonVersion, envPythonVersion].some(
            (version) => version !== pythonVersion
        ) ||
        authManager !== profile.authManager
    )
        throw new SchemaReplayError(
            'SCHEMA_VERSION_UNSUPPORTED',
            `${repositoryUrl}의 Airflow 실행 구성이 지원 목록과 다릅니다. 감지: Airflow ${airflowVersion}, Python ${pythonVersion}, auth manager ${authManager}. 지원: Airflow 3.3.1 / Python 3.12 / FAB auth manager.`
        );
    return {
        ...profile,
        airflowVersion,
        pythonVersion,
        airflowImage: `apache/airflow:${airflowVersion}-python${pythonVersion}`,
    };
}

// Read only static HCL attributes. Never evaluate repository expressions or programs.
function atlasTokens(text) {
    const tokens = [];
    const pattern =
        /\s+|#[^\n]*|\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|[A-Za-z_][\w-]*|./gy;
    for (const match of text.matchAll(pattern)) {
        const value = match[0];
        if (/^\s|^#|^\/\/|^\/\*/.test(value)) continue;
        tokens.push(value);
    }
    return tokens;
}

function atlasBlocks(text) {
    const tokens = atlasTokens(text);
    let cursor = 0;
    const body = () => {
        const attributes = new Map(),
            blocks = [];
        while (cursor < tokens.length && tokens[cursor] !== '}') {
            const key = tokens[cursor++];
            if (tokens[cursor] === '=') {
                cursor++;
                const expression = [];
                let depth = 0;
                while (cursor < tokens.length) {
                    const token = tokens[cursor];
                    if (
                        !depth &&
                        (token === '}' ||
                            (expression.length &&
                                /^[\w-]+$/.test(token) &&
                                (tokens[cursor + 1] === '=' ||
                                    tokens[cursor + 1] === '{')))
                    )
                        break;
                    if (token === '[' || token === '(' || token === '{')
                        depth++;
                    if (token === ']' || token === ')' || token === '}')
                        depth--;
                    expression.push(token);
                    cursor++;
                    // A quoted label followed by a block starts the next entry.
                    if (
                        !depth &&
                        tokens[cursor + 1]?.startsWith('"') &&
                        tokens[cursor + 2] === '{'
                    )
                        break;
                }
                attributes.set(key, expression);
            } else {
                const labels = [];
                while (tokens[cursor]?.startsWith('"'))
                    labels.push(JSON.parse(tokens[cursor++]));
                if (tokens[cursor] !== '{') continue;
                cursor++;
                const child = body();
                if (tokens[cursor] === '}') cursor++;
                blocks.push({ key, labels, ...child });
            }
        }
        return { attributes, blocks };
    };
    return body().blocks;
}

function staticStrings(expression) {
    if (!expression?.length) return null;
    const values = expression.filter(
        (token) => !['[', ']', ','].includes(token)
    );
    if (
        !values.length ||
        values.some((token) => !/^"(?:\\.|[^"\\])*"$/.test(token))
    )
        return null;
    const strings = values.map((token) => JSON.parse(token));
    return strings.some((value) => value.includes('${') || value.includes('%{'))
        ? null
        : strings;
}

function schemaChoice(candidates, selection) {
    // Environments pointing at identical inputs do not require a choice.
    const unique = [
        ...new Map(
            candidates.map((candidate) => [candidate.id, candidate])
        ).values(),
    ];
    if (selection && selection !== 'choose') {
        const selected = unique.find((candidate) => candidate.id === selection);
        if (selected && !selected.problem) return selected;
        if (selected?.problem)
            throw new SchemaReplayError(
                selected.problemCode ?? 'SCHEMA_CONFIGURATION_MISSING',
                selected.problem
            );
        throw new SchemaReplayError(
            'SCHEMA_SELECTION_STALE',
            '선택했던 스키마 입력이 현재 브랜치에 없습니다. 다시 Sync하여 후보를 선택하세요.'
        );
    }
    if (unique.length && unique.every((candidate) => candidate.problem)) {
        throw new SchemaReplayError(
            unique.every(
                (candidate) =>
                    candidate.problemCode === 'SCHEMA_RUNNER_UNSUPPORTED'
            )
                ? 'SCHEMA_RUNNER_UNSUPPORTED'
                : 'SCHEMA_CONFIGURATION_MISSING',
            unique
                .map(
                    (candidate) => `${candidate.evidence}: ${candidate.problem}`
                )
                .join(' · ')
        );
    }
    if (unique.length === 1 && selection !== 'choose') {
        return unique[0];
    }
    if (unique.length) {
        const error = new SchemaReplayError(
            'SCHEMA_SELECTION_REQUIRED',
            '스키마 입력을 자동으로 확정할 수 없습니다. 사용할 입력을 선택하세요.'
        );
        error.candidates = unique.map(
            ({ id, label, path, files, evidence, problem }) => ({
                id,
                label,
                path,
                files: files.length,
                evidence,
                ...(problem ? { problem } : {}),
            })
        );
        throw error;
    }
    return null;
}

const ignoredSchemaPath =
    /(?:^|\/)(?:node_modules|\.git|vendor|dist|build)(?:\/|$)/;
const incidentalSqlPath =
    /(?:^|\/)(?:tests?|__tests__|fixtures?|examples?|docs?|seeds?|rollbacks?|down)(?:\/|$)/i;
const sqlStructure = (sql) =>
    sql.replace(
        /'(?:''|\\.|[^'\\])*'|(\$(?:[A-Za-z_]\w*)?\$)[\s\S]*?\1|\/\*[\s\S]*?\*\/|--[^\n]*/g,
        ''
    );

function detectedSchemaSources(input) {
    const names = [...input.keys()].sort();
    const candidates = [];
    const configuredRoots = new Set();
    for (const config of names.filter((name) =>
        /(?:^|\/)atlas\.hcl$/.test(name)
    )) {
        const root = config.includes('/')
            ? config.slice(0, config.lastIndexOf('/') + 1)
            : '';
        configuredRoots.add(root);
        let environments;
        try {
            environments = atlasBlocks(input.get(config)).filter(
                (block) => block.key === 'env'
            );
        } catch {
            environments = [];
        }
        if (!environments.length)
            candidates.push({
                id: `config:${config}`,
                kind: 'atlas-schema',
                label: 'Atlas 설정 확인 필요',
                path: config,
                files: [],
                evidence: config,
                problem:
                    '환경과 정적 schema.src를 확인하세요. 동적 설정은 자동 실행하지 않습니다.',
            });
        for (const env of environments) {
            const schema = env.blocks.find((block) => block.key === 'schema');
            const migration = env.blocks.find(
                (block) => block.key === 'migration'
            );
            const sourceExpression =
                schema?.attributes.get('src') ?? env.attributes.get('src');
            const migrationExpression = migration?.attributes.get('dir');
            for (const [mode, expression] of [
                ...(sourceExpression
                    ? [['declarative', sourceExpression]]
                    : []),
                ...(migrationExpression
                    ? [['versioned', migrationExpression]]
                    : []),
                ...(!sourceExpression && !migrationExpression
                    ? [['declarative', undefined]]
                    : []),
            ]) {
                const urls = staticStrings(expression);
                const kind =
                    mode === 'declarative' ? 'atlas-schema' : 'sql-migrations';
                const evidence = `${config} · ${env.labels[0] ?? 'env'}`;
                const files = new Set();
                const targets = [];
                let problem;
                let problemCode;
                const formatExpression = migration?.attributes.get('format');
                const format = !formatExpression
                    ? 'atlas'
                    : (staticStrings(formatExpression)?.[0] ??
                      (formatExpression.length === 1
                          ? formatExpression[0]
                          : undefined));
                if (mode === 'versioned' && format !== 'atlas') {
                    problem =
                        '이 Atlas migration format은 아직 지원하지 않습니다. atlas 형식 또는 해당 도구의 공식 실행 설정을 선택하세요.';
                    problemCode = 'SCHEMA_RUNNER_UNSUPPORTED';
                }
                if (!urls)
                    problem =
                        '정적 file:// 스키마 경로를 해석할 수 없습니다. 변수·외부 프로그램·원격 입력은 자동 실행하지 않습니다.';
                for (const url of urls ?? []) {
                    const relative = url.startsWith('file://')
                        ? url.slice(7)
                        : null;
                    if (
                        !relative ||
                        relative.startsWith('/') ||
                        /[?%\\]/.test(relative) ||
                        [...relative].some(
                            (character) => character.charCodeAt(0) < 32
                        )
                    ) {
                        problem =
                            '저장소 내부의 정적 file:// SQL 경로만 사용할 수 있습니다.';
                        continue;
                    }
                    const parts = `${root}${relative}`.split('/');
                    const normalized = [];
                    for (const part of parts) {
                        if (part === '..') {
                            if (!normalized.length) {
                                problem =
                                    '스키마 경로가 저장소 밖을 가리킵니다.';
                                break;
                            }
                            normalized.pop();
                        } else if (part && part !== '.') normalized.push(part);
                    }
                    const target = normalized.join('/');
                    targets.push(target);
                    const matches = names.filter(
                        (name) =>
                            name === target || name.startsWith(target + '/')
                    );
                    const sql = matches.filter((name) => name.endsWith('.sql'));
                    if (matches.some((name) => name.endsWith('.hcl')))
                        problem =
                            'Atlas HCL 스키마 재현은 아직 지원하지 않습니다. SQL 스키마 입력을 선택하세요.';
                    if (!sql.length)
                        problem ??= `스키마 SQL을 찾지 못했습니다: ${target}`;
                    for (const name of sql) files.add(name);
                }
                let databaseType;
                for (const attribute of ['dev', 'url']) {
                    const value = staticStrings(
                        env.attributes.get(attribute)
                    )?.[0];
                    if (!value) continue;
                    const detected = databaseTypeFromUrl(value);
                    if (!detected)
                        problem = '지원하지 않는 Atlas DB 종류입니다.';
                    else if (
                        databaseType &&
                        databaseType !== detected &&
                        ![
                            ['mysql', 'mariadb'],
                            ['postgresql', 'cockroachdb'],
                        ].some(
                            (family) =>
                                family.includes(databaseType) &&
                                family.includes(detected)
                        )
                    )
                        problem = 'Atlas dev와 url의 DB 종류가 다릅니다.';
                    else databaseType ??= detected;
                }
                const sorted = [...files].sort((a, b) =>
                    kind === 'sql-migrations'
                        ? a.localeCompare(b, 'en', { numeric: true })
                        : a.localeCompare(b)
                );
                if (mode === 'versioned') {
                    if (targets.length !== 1)
                        problem ??=
                            'Atlas 마이그레이션은 디렉터리 하나를 선택하세요.';
                    const checksum = `${targets[0]}/atlas.sum`;
                    if (input.has(checksum)) sorted.push(checksum);
                    else
                        problem ??=
                            'Atlas 마이그레이션 디렉터리에 atlas.sum이 없습니다. 공식 atlas migrate hash로 이력을 준비하세요.';
                }
                candidates.push({
                    runner: 'atlas',
                    atlas: {
                        config,
                        environment: env.labels[0] ?? 'env',
                        mode,
                        targets: [...targets],
                        pairedSources: staticStrings(sourceExpression) ?? [],
                        pairedMigrations:
                            staticStrings(migrationExpression) ?? [],
                    },
                    id: `atlas:${kind}:${targets.sort().join('|') || evidence}${databaseType && databaseType !== 'postgresql' ? `:${databaseType}` : ''}`,
                    kind,
                    ...(databaseType ? { databaseType } : {}),
                    label:
                        kind === 'atlas-schema'
                            ? 'Atlas 선언 스키마'
                            : 'Atlas SQL 마이그레이션',
                    prefix: root,
                    path: urls?.join(' · ') ?? config,
                    files: sorted,
                    evidence,
                    ...(problem
                        ? { problem, ...(problemCode ? { problemCode } : {}) }
                        : {}),
                });
            }
        }
    }
    for (const name of names.filter(
        (name) => name.endsWith('.hcl') && !incidentalSqlPath.test(name)
    )) {
        if ([...configuredRoots].some((root) => name.startsWith(root)))
            continue;
        if (!/^\s*(?:schema|table)\s+"/m.test(input.get(name))) continue;
        candidates.push({
            id: `hcl:${name}`,
            kind: 'atlas-hcl',
            label: 'Atlas HCL 스키마',
            path: name,
            files: [name],
            evidence: 'HCL 스키마 정의 감지',
            problem:
                'Atlas HCL 스키마 재현은 아직 지원하지 않습니다. SQL 스키마 입력이 필요합니다.',
        });
    }
    candidates.push(
        ...flywaySources(input).filter((candidate) => !candidate.disabled)
    );
    const configuredFiles = new Set(
        candidates.flatMap((candidate) => candidate.files)
    );
    const groups = new Map();
    for (const name of names.filter(
        (name) =>
            name.endsWith('.sql') &&
            !/\.down\.sql$/i.test(name) &&
            !incidentalSqlPath.test(name)
    )) {
        if (
            configuredFiles.has(name) ||
            [...configuredRoots].some((root) => name.startsWith(root))
        )
            continue;
        const sql = sqlStructure(input.get(name));
        if (
            !/\b(?:CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|SCHEMA|TYPE|VIEW|INDEX|EXTENSION|FUNCTION|SEQUENCE)|ALTER\s+TABLE)\b/i.test(
                sql
            )
        )
            continue;
        if (/(?:^|\/)(?:V[^/]*__|R__)/i.test(name)) continue; // Flyway requires its configured runner.
        const directory = name.includes('/')
            ? name.slice(0, name.lastIndexOf('/') + 1)
            : '';
        const schemaDirectory =
            /^(.*\/(?:schema|schemas)\/|(?:schema|schemas)\/)/i.exec(name)?.[0];
        const migrationDirectory =
            /^(.*\/(?:migration|migrations)\/|(?:migration|migrations)\/)/i.exec(
                name
            )?.[0];
        const prefix = schemaDirectory ?? migrationDirectory ?? directory;
        const migration =
            !schemaDirectory &&
            (migrationDirectory || /(?:^|\/)\d[^/]*\.sql$/.test(name));
        const kind = migration ? 'sql-migrations' : 'atlas-schema';
        const key = `${kind}:${prefix}`;
        if (!groups.has(key))
            groups.set(key, {
                id: `sql:${key}`,
                kind,
                label: migration ? 'SQL 마이그레이션' : 'SQL 선언 스키마',
                prefix,
                path: `${prefix}*.sql`,
                files: [],
                evidence: 'SQL 경로와 테이블 정의 감지',
                recursive: Boolean(schemaDirectory || migrationDirectory),
            });
        groups.get(key).files.push(name);
    }
    for (const group of groups.values()) {
        // Include every SQL file in the inferred input, not only files with CREATE TABLE.
        group.files = names.filter(
            (name) =>
                name.endsWith('.sql') &&
                !incidentalSqlPath.test(name) &&
                !/\.down\.sql$/i.test(name) &&
                !configuredFiles.has(name) &&
                ![...configuredRoots].some((root) => name.startsWith(root)) &&
                (group.prefix
                    ? name.startsWith(group.prefix) &&
                      (group.recursive ||
                          !name.slice(group.prefix.length).includes('/'))
                    : !name.includes('/'))
        );
        if (group.files.some((name) => /(?:^|\/)(?:V[^/]*__|R__)/i.test(name)))
            continue;
        if (
            group.kind === 'atlas-schema' &&
            group.files.some((name) =>
                /\b(?:ALTER\s+TABLE|DROP\s+TABLE|INSERT\s+INTO)\b/i.test(
                    sqlStructure(input.get(name))
                )
            )
        )
            group.problem =
                '선언 스키마와 변경·데이터 SQL이 섞여 있습니다. 입력 구성을 확인하세요.';
        if (group.kind === 'sql-migrations')
            group.files.sort((a, b) =>
                a.localeCompare(b, 'en', { numeric: true })
            );
        candidates.push(group);
    }
    for (const candidate of candidates) {
        if (
            candidate.files.some((name) =>
                /--\s*(?:\+goose\s+Down|\+migrate\s+Down|migrate:down)/i.test(
                    input.get(name)
                )
            )
        )
            candidate.problem =
                'Up/Down 구간이 함께 들어 있는 SQL은 전용 마이그레이션 실행 설정이 필요합니다.';
    }
    return candidates;
}

export function selectSchemaSource(input, repositoryUrl = '', selection) {
    const names = [...(input instanceof Map ? input.keys() : input)];
    const configuredAirflow = airflowProfile(repositoryUrl);
    if (configuredAirflow) {
        const missing = configuredAirflow.files.filter(
            (name) => !names.includes(name)
        );
        if (missing.length)
            throw new SchemaReplayError(
                'SCHEMA_CONFIGURATION_MISSING',
                `${repositoryUrl}의 Airflow 버전 입력이 부족합니다. 누락: ${missing.join(', ')}`
            );
        if (!(input instanceof Map))
            throw new SchemaReplayError(
                'SCHEMA_CONFIGURATION_MISSING',
                `${repositoryUrl}의 Airflow 버전 파일 내용을 읽지 못했습니다.`
            );
        const profile = resolveAirflowConfiguration(
            input,
            repositoryUrl,
            configuredAirflow
        );
        return schemaChoice(
            [
                {
                    evidence: 'KeepERD 호환 프로필',
                    id: `profile:airflow-metadata:${repositoryUrl.toLowerCase()}`,
                    kind: 'airflow-metadata',
                    label: 'Airflow 메타 DB',
                    path: `Dockerfile · Airflow ${profile.airflowVersion}`,
                    files: configuredAirflow.files,
                    profile,
                },
            ],
            selection
        );
    }
    const configuredAlembic = alembicProfile(repositoryUrl);
    if (configuredAlembic) {
        const missing = [
            configuredAlembic.config,
            configuredAlembic.environment,
        ].filter((name) => !names.includes(name));
        const prefix = `${configuredAlembic.location}/`;
        const revisions = names
            .filter(
                (name) =>
                    name.startsWith(prefix) &&
                    name.endsWith('.py') &&
                    !name.endsWith('/__init__.py')
            )
            .sort();
        if (missing.length || !revisions.length)
            throw new SchemaReplayError(
                'SCHEMA_CONFIGURATION_MISSING',
                `${repositoryUrl}의 Alembic 입력이 부족합니다. 누락: ${[
                    ...missing,
                    ...(!revisions.length
                        ? [`${configuredAlembic.location}/*.py`]
                        : []),
                ].join(', ')}`
            );
        return schemaChoice(
            [
                {
                    evidence: 'KeepERD 호환 프로필',
                    id: `profile:alembic:${repositoryUrl.toLowerCase()}`,
                    kind: 'alembic',
                    label: 'Alembic Python 마이그레이션',
                    prefix,
                    path: `${configuredAlembic.location}/*.py`,
                    files: [
                        configuredAlembic.config,
                        configuredAlembic.environment,
                        ...revisions,
                    ],
                    revisions,
                    profile: configuredAlembic,
                },
            ],
            selection
        );
    }
    const profile =
        input instanceof Map && flywaySources(input).length > 0
            ? null
            : flywayProfile(repositoryUrl);
    if (profile) {
        const prefix = `${profile.location}/`;
        const files = names
            .filter(
                (name) =>
                    name.startsWith(prefix) &&
                    /\/(?:V[^/]*__[^/]+|R__[^/]+)\.sql$/i.test(name)
            )
            .sort();
        if (!files.length)
            throw new SchemaReplayError(
                'SCHEMA_CONFIGURATION_MISSING',
                `${repositoryUrl}의 Flyway 설정 경로(${profile.location})에 V/R SQL 마이그레이션이 없습니다.`
            );
        return schemaChoice(
            [
                {
                    evidence: 'KeepERD 호환 프로필',
                    id: `profile:flyway:${repositoryUrl.toLowerCase()}`,
                    kind: 'flyway',
                    databaseType: 'postgresql',
                    label: 'Flyway SQL 마이그레이션',
                    prefix,
                    path: `${profile.location}/{V,R}*.sql`,
                    files,
                    profile,
                },
            ],
            selection
        );
    }

    const definitions = [
        {
            kind: 'atlas-schema',
            label: 'Atlas 선언 스키마',
            prefix: 'db/schema/',
            path: 'db/schema/*.sql',
        },
        {
            kind: 'sql-migrations',
            label: 'SQL 마이그레이션',
            prefix: 'db/migration/',
            path: 'db/migration/*.sql',
        },
    ];
    if (input instanceof Map) {
        const detected = detectedSchemaSources(input);
        // Retain the established db/schema-over-db/migration preference per service.
        const standard = [];
        if (!names.includes('atlas.hcl')) {
            for (const definition of definitions) {
                const files = names
                    .filter(
                        (name) =>
                            name.startsWith(definition.prefix) &&
                            name.endsWith('.sql') &&
                            !/\.down\.sql$/i.test(name)
                    )
                    .sort();
                if (files.length) {
                    const inferred = detected.find(
                        (candidate) =>
                            candidate.prefix === definition.prefix &&
                            candidate.kind === definition.kind
                    );
                    standard.push({
                        ...definition,
                        id: `sql:${definition.kind}:${definition.prefix}`,
                        files: inferred?.files ?? files,
                        ...(inferred?.problem
                            ? { problem: inferred.problem }
                            : files.some((name) =>
                                    /--\s*(?:\+goose\s+Down|\+migrate\s+Down|migrate:down)/i.test(
                                        input.get(name)
                                    )
                                )
                              ? {
                                    problem:
                                        'Up/Down 구간이 함께 들어 있는 SQL은 전용 마이그레이션 실행 설정이 필요합니다.',
                                }
                              : {}),
                        evidence: '기존 표준 SQL 경로',
                    });
                    break;
                }
            }
        }
        const candidates = [
            ...standard,
            ...detected.filter(
                (candidate) =>
                    !standard.some(
                        (known) =>
                            known.prefix === candidate.prefix &&
                            known.kind === candidate.kind
                    )
            ),
        ];
        const preferred = candidates.filter((candidate) => {
            if (
                candidate.kind !== 'sql-migrations' ||
                !candidate.id.startsWith('sql:')
            )
                return true;
            const sibling = candidate.prefix.replace(
                /migrations?\/$/i,
                'schema/'
            );
            return !candidates.some(
                (other) =>
                    other.kind === 'atlas-schema' &&
                    [
                        sibling,
                        sibling.replace(/schema\/$/, 'schemas/'),
                    ].includes(other.prefix)
            );
        });
        const automatic = preferred.filter((candidate) => {
            if (
                candidate.runner !== 'atlas' ||
                candidate.atlas.mode !== 'declarative' ||
                candidate.problem
            )
                return true;
            const paired = candidates.filter(
                (other) =>
                    other.runner === 'atlas' &&
                    other.atlas.mode === 'versioned' &&
                    !other.problem &&
                    other.atlas.config === candidate.atlas.config &&
                    candidates.some(
                        (link) =>
                            link.id === candidate.id &&
                            link.atlas?.config === candidate.atlas.config &&
                            link.atlas.pairedMigrations.includes(other.path)
                    ) &&
                    (!candidate.databaseType ||
                        !other.databaseType ||
                        candidate.databaseType === other.databaseType)
            );
            return new Set(paired.map((other) => other.id)).size !== 1;
        });
        const source = schemaChoice(
            selection ? preferred : automatic,
            selection
        );
        if (source) return detectDatabase(input, source);
    }
    for (const definition of input instanceof Map ? [] : definitions) {
        const files = names
            .filter(
                (name) =>
                    name.startsWith(definition.prefix) && name.endsWith('.sql')
            )
            .sort();
        if (files.length) return { ...definition, files };
    }
    const disabledFlyway =
        input instanceof Map &&
        flywaySources(input).find((source) => source.disabled);
    if (disabledFlyway)
        throw new SchemaReplayError(
            'SCHEMA_CONFIGURATION_MISSING',
            disabledFlyway.problem
        );
    if (
        names.some(
            (name) =>
                name.startsWith('src/main/resources/db/migration/') ||
                /(?:^|\/)(?:V[^/]*__|R__)[^/]*\.sql$/i.test(name)
        )
    )
        throw new SchemaReplayError(
            'SCHEMA_METHOD_UNSUPPORTED',
            '이 저장소의 Flyway 실행 설정이 KeepERD에 등록되지 않았습니다.'
        );
    if (
        names.includes('alembic.ini') ||
        names.some((name) => name.startsWith('alembic/versions/'))
    )
        throw new SchemaReplayError(
            'SCHEMA_METHOD_UNSUPPORTED',
            '이 저장소의 Alembic 실행 설정이 KeepERD에 등록되지 않았습니다.'
        );
    throw new SchemaReplayError(
        'SCHEMA_SOURCE_NOT_FOUND',
        '지원 가능한 SQL 스키마 입력을 찾지 못했습니다.'
    );
}

export function flywayDockerArguments({
    profile,
    network,
    databaseHost,
    database,
    migrationDirectory,
}) {
    return [
        'run',
        '--rm',
        '--network',
        network,
        '--memory=512m',
        '--cpus=1',
        '--pids-limit=128',
        '--mount',
        `type=bind,src=${migrationDirectory},dst=/flyway/sql,readonly`,
        profile.flywayImage,
        `-url=jdbc:postgresql://${databaseHost}:5432/${database}`,
        '-user=postgres',
        '-password=',
        `-locations=${profile.locations ? profile.locations.map((location) => `filesystem:/flyway/sql/${location}`).join(',') : 'filesystem:/flyway/sql'}`,
        ...Object.entries(profile.placeholders ?? {}).map(
            ([name, value]) => `-placeholders.${name}=${value}`
        ),
        ...Object.entries(profile.options ?? {}).map(
            ([name, value]) => `-${name}=${value}`
        ),
        '-connectRetries=10',
        '-validateMigrationNaming=true',
        '-failOnMissingLocations=true',
        `-schemas=${profile.schemas.join(',')}`,
        `-defaultSchema=${profile.defaultSchema}`,
        ...(profile.initSql ? [`-initSql=${profile.initSql}`] : []),
        'migrate',
    ];
}

// Execution identity is part of source_revision, including remote Git captures.
// Keep credentials out of stored metadata; only a digest of resolved settings is returned.
export function schemaReplayFingerprint(source, files) {
    return createHash('sha256')
        .update(
            JSON.stringify({
                contract: 2,
                id: source.id ?? null,
                kind: source.kind,
                runner: source.runner ?? null,
                databaseType: source.databaseType ?? null,
                atlas: source.atlas
                    ? { mode: source.atlas.mode, targets: source.atlas.targets }
                    : null,
                profile: source.profile ?? null,
                files: source.files.map((name) => [name, files.get(name)]),
            })
        )
        .digest('hex')
        .slice(0, 24);
}
