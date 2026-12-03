import path from 'node:path';
import { databaseTypeFromUrl } from './database-engines.js';

export const isIncidentalMigrationConfig = (name) =>
    /(?:^|\/)(?:test|tests|fixtures|examples|docs|node_modules|build|dist|target)(?:\/|$)/i.test(
        name
    );
export const isFlywayConfig = (name) =>
    /(?:^|\/)flyway\.(?:conf|toml)$/.test(name);
const identifier = (value) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
// Deliberately support a documented static subset, never execute a project or
// resolve environment/secret providers. Unsupported syntax is an actionable error.
function literal(value) {
    value = value.trim();
    if (value.startsWith('[')) {
        const parsed = JSON.parse(value);
        if (!Array.isArray(parsed) || parsed.some((v) => typeof v !== 'string'))
            throw Error();
        return parsed;
    }
    if (value.startsWith('"')) return JSON.parse(value);
    if (/^'[^']*'$/.test(value)) return value.slice(1, -1);
    if (/^(?:true|false|\d+)$/.test(value)) return value;
    throw Error();
}
function properties(text, toml) {
    const entries = new Map();
    let section = '';
    for (const original of text.split(/\r?\n/)) {
        const line = original.trim();
        if (!line || line.startsWith('#') || line.startsWith(';')) continue;
        if (toml && /^\[[A-Za-z0-9_.-]+\]$/.test(line)) {
            section = line.slice(1, -1) + '.';
            continue;
        }
        const match = /^([A-Za-z0-9_.-]+)\s*=\s*(.*)$/.exec(line);
        if (!match) throw Error();
        const key = section + match[1];
        if (entries.has(key)) throw Error();
        const value = toml ? literal(match[2]) : match[2].trim();
        if (
            (JSON.stringify(value).includes('${') &&
                !/\.(?:url|user|password)$/.test(key)) ||
            JSON.stringify(value).includes('\\')
        )
            throw Error();
        entries.set(key, value);
    }
    return entries;
}
function springEntries(text) {
    const stack = [],
        entries = [];
    for (const line of text.split(/\r?\n/)) {
        if (!line.trim() || line.trim().startsWith('#')) continue;
        const match = /^( *)([A-Za-z0-9_.-]+):\s*(.*)$/.exec(line);
        if (!match) {
            if (
                stack
                    .map((item) => item[1])
                    .join('.')
                    .startsWith('spring.flyway')
            )
                entries.push(['spring.flyway.unsupportedSyntax', 'true']);
            continue;
        }
        const indent = match[1].length;
        while (stack.length && stack.at(-1)[0] >= indent) stack.pop();
        const key = [...stack.map((item) => item[1]), match[2]].join('.');
        entries.push([key, match[3]]);
        if (!match[3]) stack.push([indent, match[2]]);
    }
    return entries;
}
function springProperties(text) {
    const parsed = springEntries(text);
    if (
        !parsed.some(
            ([key]) =>
                key === 'spring.flyway' || key.startsWith('spring.flyway.')
        )
    )
        return null;
    if (
        /^\s*(?:---|\.\.\.)(?:\s|$)/m.test(text) ||
        parsed.some(([key]) =>
            /^spring\.(?:config\.activate|profiles)(?:\.|$)/.test(key)
        )
    )
        return 'flyway.unsupportedSyntax=true';
    const entries = [];
    let datasourceUrl;
    const names = {
        'default-schema': 'defaultSchema',
        'validate-migration-naming': 'validateMigrationNaming',
        'clean-disabled': 'cleanDisabled',
        'fail-on-missing-locations': 'failOnMissingLocations',
        'baseline-on-migrate': 'baselineOnMigrate',
        'validate-on-migrate': 'validateOnMigrate',
    };
    for (const [key, raw] of parsed) {
        if (!raw) continue;
        if (key === 'spring.flyway' && raw)
            return 'flyway.unsupportedSyntax=true';
        if (key === 'spring.datasource.url')
            datasourceUrl = raw.trim().replace(/^(['"])(.*)\1$/, '$2');
        if (!key.startsWith('spring.flyway.')) continue;
        const suffix = key.slice(14);
        if (suffix === 'enabled') {
            if (raw === 'false') return 'flyway.disabled=true';
            if (raw !== 'true') return 'flyway.unsupportedSyntax=true';
            continue;
        }
        const mapped = names[suffix] ?? suffix;
        let value = raw.trim();
        if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
        if (mapped === 'locations')
            value = value.replace(
                /classpath:/g,
                'filesystem:src/main/resources/'
            );
        entries.push(`flyway.${mapped}=${value}`);
    }
    if (!entries.some((line) => line.startsWith('flyway.locations=')))
        entries.push(
            'flyway.locations=filesystem:src/main/resources/db/migration'
        );
    if (
        entries.length &&
        datasourceUrl &&
        !entries.some((line) => line.startsWith('flyway.url='))
    )
        entries.push(`flyway.url=${datasourceUrl}`);
    return entries.length ? entries.join('\n') : null;
}
const springRoot = (name) =>
    /^(.*)src\/main\/resources\/(?:config\/)?application[^/]*$/.exec(
        name
    )?.[1] ??
    /^(.*)config\/application[^/]*$/.exec(name)?.[1] ??
    name.slice(0, name.lastIndexOf('/') + 1);

export function flywaySources(input) {
    const native = [...input.keys()].filter(
        (name) => isFlywayConfig(name) && !isIncidentalMigrationConfig(name)
    );
    const virtual = new Map(input);
    const spring = [];
    for (const [name, text] of input) {
        if (isIncidentalMigrationConfig(name)) continue;
        if (!/(?:^|\/)application(?:-[A-Za-z0-9_-]+)?\.ya?ml$/.test(name))
            continue;
        const overlay = /(?:^|\/)application-[^/]+\.ya?ml$/.test(name);
        const config = springProperties(text);
        if (!config) continue;
        const root = springRoot(name);
        // Preserve every physical source; Spring merges them, our static subset does not.
        const key = root + '.keeperd-' + name.replaceAll('/', '_') + '.conf';
        const conflicting = [...input.keys()].some(
            (other) =>
                other !== name &&
                !isIncidentalMigrationConfig(other) &&
                /(?:^|\/)application\.ya?ml$/.test(other) &&
                !overlay &&
                springRoot(other) === root
        );
        const problem = overlay
            ? 'Spring 프로필 오버레이는 단독 재현하지 않습니다. 기본 설정을 병합한 정적 flyway.conf/toml을 제공하세요.'
            : conflicting
              ? '같은 모듈에 여러 Spring 기본 설정이 있습니다. 일부 설정만 선택하지 않습니다. 병합한 정적 flyway.conf/toml을 제공하세요.'
              : undefined;
        virtual.set(key, config);
        spring.push({
            key,
            name,
            problem,
            disabled: config === 'flyway.disabled=true',
        });
    }
    return [...native, ...spring.map((item) => item.key)].map((config) => {
        const input = virtual;
        const root = config.includes('/')
            ? config.slice(0, config.lastIndexOf('/') + 1)
            : '';
        const base = {
            id: `flyway:${config}`,
            kind: 'flyway',
            runner: 'flyway',
            label: 'Flyway 공식 SQL 마이그레이션',
            path: spring.find((item) => item.key === config)?.name ?? config,
            evidence:
                spring.find((item) => item.key === config)?.name ?? config,
            files: [],
            prefix: root,
        };
        if (spring.find((item) => item.key === config)?.disabled)
            return {
                ...base,
                disabled: true,
                problem:
                    'Spring Flyway가 명시적으로 비활성화되어 있습니다. 기존 호환 프로필을 자동 실행하지 않습니다.',
            };
        const springProblem = spring.find(
            (item) => item.key === config
        )?.problem;
        if (springProblem) return { ...base, problem: springProblem };
        try {
            const values = properties(
                input.get(config),
                config.endsWith('.toml')
            );
            const environments = [
                ...new Set(
                    [...values.keys()]
                        .map((k) => /^environments\.([^.]+)\./.exec(k)?.[1])
                        .filter(Boolean)
                ),
            ];
            const environment =
                values.get('flyway.environment') ??
                (environments.length === 1 ? environments[0] : undefined);
            if (environments.length > 1 && !environment) throw Error();
            if (environment && !environments.includes(environment))
                throw Error();
            const env = environment ? `environments.${environment}.` : '';
            const get = (k) =>
                (env ? values.get(env + k) : undefined) ??
                values.get('flyway.' + k);
            const list = (value, fallback) =>
                value === undefined
                    ? fallback
                    : Array.isArray(value)
                      ? value
                      : String(value)
                            .split(',')
                            .map((v) => v.trim())
                            .filter(Boolean);
            const locations = list(get('locations'), ['filesystem:sql']);
            const directories = locations.map((location) => {
                if (!location.startsWith('filesystem:')) throw Error();
                const relative = location.slice(11);
                if (
                    !relative ||
                    relative.startsWith('/') ||
                    /[?*\\]/.test(relative)
                )
                    throw Error();
                const normalized = path.posix.normalize(root + relative);
                if (normalized === '..' || normalized.startsWith('../'))
                    throw Error();
                return normalized.replace(/\/$/, '');
            });
            if (
                [...input.keys()].some(
                    (name) =>
                        /\.(?:java|kt)$/.test(name) &&
                        directories.some((dir) =>
                            ['java', 'kotlin'].some(
                                (language) =>
                                    dir.includes('src/main/resources') &&
                                    name.startsWith(
                                        dir.replace(
                                            /src\/main\/resources(?=\/|$)/,
                                            `src/main/${language}`
                                        ) + '/'
                                    )
                            )
                        )
                )
            ) {
                return {
                    ...base,
                    problem:
                        'Flyway Java/Kotlin 마이그레이션이 포함되어 있습니다. SQL 일부만 재현하지 않습니다. 전용 실행 설정이 필요합니다.',
                };
            }
            const schemas = list(get('schemas'), ['public']);
            const defaultSchema = get('defaultSchema') ?? schemas[0];
            if (
                !schemas.length ||
                !schemas.every(identifier) ||
                !identifier(defaultSchema)
            )
                throw Error();
            const url = get('url');
            const databaseType = url
                ? databaseTypeFromUrl(String(url).replace(/^jdbc:/, ''))
                : undefined;
            if (url && !databaseType && !String(url).startsWith('${'))
                throw Error();
            const allowed = new Set([
                'locations',
                'schemas',
                'defaultSchema',
                'url',
                'user',
                'password',
                'environment',
                'connectRetries',
                'baselineOnMigrate',
                'validateOnMigrate',
                'validateMigrationNaming',
                'cleanDisabled',
                'failOnMissingLocations',
            ]);
            const placeholders = {};
            for (const [key, value] of values) {
                if (/^environments\.[^.]+\.flyway(?:\.|$)/.test(key))
                    throw Error();
                if (key.startsWith('flyway.placeholders.')) {
                    const name = key.slice(20);
                    if (!identifier(name) || typeof value !== 'string')
                        throw Error();
                    placeholders[name] = value;
                } else if (
                    key.startsWith('flyway.') &&
                    !allowed.has(key.slice(7))
                )
                    throw Error();
                else if (
                    key.startsWith('environments.') &&
                    !/^environments\.[^.]+\.(?:url|user|password|schemas)$/.test(
                        key
                    )
                )
                    throw Error();
                else if (
                    !key.startsWith('flyway.') &&
                    !key.startsWith('environments.')
                )
                    throw Error();
            }
            const files = [...input.keys()]
                .filter(
                    (name) =>
                        name.endsWith('.sql') &&
                        directories.some((dir) => name.startsWith(dir + '/'))
                )
                .sort();
            if (!files.length) throw Error();
            if (databaseType && databaseType !== 'postgresql')
                return {
                    ...base,
                    problem:
                        '현재 Flyway 공식 재현은 PostgreSQL만 지원합니다. 다른 DB 설정을 PostgreSQL로 추측하지 않습니다.',
                };
            return {
                ...base,
                files,
                databaseType,
                profile: {
                    flywayImage: 'redgate/flyway:11.7.2-alpine',
                    schemas,
                    defaultSchema,
                    placeholders,
                    locations: directories,
                    generic: true,
                    options: Object.fromEntries(
                        ['baselineOnMigrate', 'validateOnMigrate']
                            .filter((key) => get(key) !== undefined)
                            .map((key) => {
                                if (!['true', 'false'].includes(get(key)))
                                    throw Error();
                                return [key, get(key)];
                            })
                    ),
                },
            };
        } catch {
            return {
                ...base,
                problem:
                    'Flyway 정적 설정을 해석하지 못했습니다. filesystem 상대 경로·schemas·defaultSchema·정적 placeholders를 확인하세요. 동적 값·여러 미선택 환경·콜백 실행 설정·확장 구문은 아직 지원하지 않습니다.',
            };
        }
    });
}
