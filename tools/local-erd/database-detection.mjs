import { databaseEngines } from './database-engines.js';
import { detectDatabaseFromSQL } from './sql-database-detection.mjs';

// Read declarations as data: never import repository code or read private .env files.
export const databaseConfigPaths = [
    '*.prisma',
    ':(glob)**/drizzle.config.*',
    ':(glob)**/knexfile.*',
    ':(glob)**/compose.yml',
    ':(glob)**/compose.yaml',
    ':(glob)**/docker-compose.yml',
    ':(glob)**/docker-compose.yaml',
    ':(glob)**/compose.override.yml',
    ':(glob)**/compose.override.yaml',
    ':(glob)**/docker-compose.override.yml',
    ':(glob)**/docker-compose.override.yaml',
];
export const isDatabaseConfigFile = (name) =>
    /(?:^|\/)(?:[^/]+\.prisma|drizzle\.config\.(?:[cm]?[jt]s)|knexfile\.(?:[cm]?[jt]s)|(?:docker-)?compose(?:\.override)?\.ya?ml)$/.test(
        name
    );

const aliases = {
    postgres: 'postgresql',
    postgresql: 'postgresql',
    pg: 'postgresql',
    mysql: 'mysql',
    mysql2: 'mysql',
    mariadb: 'mariadb',
    sqlite: 'sqlite',
    sqlite3: 'sqlite',
    'better-sqlite3': 'sqlite',
    sqlserver: 'sql_server',
    mssql: 'sql_server',
    cockroachdb: 'cockroachdb',
    oracle: 'oracle',
    oracledb: 'oracle',
    clickhouse: 'clickhouse',
};

// Strings are opaque tokens, so comments, URLs, templates and quoted examples
// cannot masquerade as declarations. Unsupported expressions stay unresolved.
function tokens(text) {
    const result = [];
    for (let index = 0; index < text.length; ) {
        const rest = text.slice(index);
        const ignored = /^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)/.exec(rest);
        if (ignored) {
            index += ignored[0].length;
            continue;
        }
        const quote = text[index];
        if (['"', "'", '`'].includes(quote)) {
            let end = index + 1;
            let staticValue = quote !== '`';
            for (; end < text.length; end++) {
                if (text[end] === '\\') {
                    staticValue = false;
                    end++;
                } else if (text[end] === quote) break;
            }
            result.push({
                value:
                    staticValue && end < text.length
                        ? text.slice(index + 1, end)
                        : null,
                string: true,
            });
            index = end + 1;
            continue;
        }
        const word = /^\w+/.exec(rest)?.[0];
        result.push({ value: word ?? text[index], string: false });
        index += word?.length ?? 1;
    }
    return result;
}

function propertyValues(input, key, separator, maximumDepth = Infinity) {
    const values = [];
    let depth = 0;
    for (let i = 0; i < input.length; i++) {
        if (!input[i].string && input[i].value === '{') depth++;
        if (!input[i].string && input[i].value === '}') depth--;
        if (depth > maximumDepth) continue;
        if (input[i].value !== key || input[i + 1]?.value !== separator)
            continue;
        const literal = input[i + 2];
        const next = input[i + 3]?.value;
        values.push(
            literal?.string &&
                literal.value !== null &&
                ((separator === '=' &&
                    (next === undefined || /^[A-Za-z_]\w*$/.test(next))) ||
                    [',', '}'].includes(next) ||
                    next === undefined)
                ? (aliases[literal.value.toLowerCase()] ?? null)
                : null
        );
    }
    return values;
}

function jsDeclaration(text, key) {
    const input = tokens(text);
    const starts = [];
    for (let i = 0; i < input.length; i++) {
        const values = input.slice(i, i + 4).map((token) => token.value);
        if (values[0] === 'export' && values[1] === 'default')
            starts.push(i + 2);
        if (values.join(' ') === 'module . exports =') starts.push(i + 4);
    }
    if (starts.length !== 1) return [null];
    let start = starts[0];
    if (
        input[start]?.value === 'defineConfig' &&
        input[start + 1]?.value === '('
    )
        start += 2;
    if (input[start]?.value !== '{') return [null];
    let depth = 0;
    let end = start;
    for (; end < input.length; end++) {
        if (input[end].string) continue;
        if (input[end].value === '{') depth++;
        if (input[end].value === '}' && --depth === 0) break;
    }
    if (end === input.length) return [null];
    if (
        input
            .slice(end + 1)
            .some((token) => token.string || ![')', ';'].includes(token.value))
    )
        return [null];
    const body = input.slice(start, end + 1);
    // Spreads and computed keys may override a literal declaration.
    if (
        body.some(
            (token, i) => token.value === '.' && body[i + 1]?.value === '.'
        ) ||
        body.some((token) => !token.string && token.value === '[')
    )
        return [null];
    if (body.some((token) => !token.string && token.value === '/'))
        return [null];
    const values = propertyValues(body, key, ':', key === 'dialect' ? 1 : 2);
    return values.length ? values : [null];
}

function declarations(name, text) {
    if (name.endsWith('.prisma')) {
        const input = tokens(text);
        const result = [];
        for (let i = 0; i < input.length; i++) {
            if (
                input[i].string ||
                input[i].value !== 'datasource' ||
                input[i + 2]?.value !== '{'
            )
                continue;
            let end = i + 3;
            while (end < input.length && input[end].value !== '}') end++;
            result.push(
                ...propertyValues(input.slice(i + 3, end), 'provider', '=')
            );
        }
        return result;
    }
    if (/(?:^|\/)drizzle\.config\./.test(name))
        return jsDeclaration(text, 'dialect');
    if (/(?:^|\/)knexfile\./.test(name)) return jsDeclaration(text, 'client');
    const result = [];
    let servicesIndent = -1;
    let serviceIndent = -1;
    let fieldIndent = -1;
    for (const line of text.split('\n')) {
        if (!line.trim() || /^\s*#/.test(line)) continue;
        const indent = /^ */.exec(line)[0].length;
        if (/^services:\s*(?:#.*)?$/.test(line)) {
            servicesIndent = indent;
            serviceIndent = -1;
            continue;
        }
        if (servicesIndent < 0) continue;
        if (indent <= servicesIndent) {
            servicesIndent = -1;
            continue;
        }
        if (serviceIndent < 0 || indent === serviceIndent) {
            serviceIndent = indent;
            fieldIndent = -1;
            if (!/^\s+[\w.-]+:\s*(?:#.*)?$/.test(line)) result.push(null);
            continue;
        }
        if (fieldIndent < 0) fieldIndent = indent;
        if (indent !== fieldIndent) continue;
        if (/^\s+<<:/.test(line)) result.push(null);
        if (!/^\s+image:/.test(line)) continue;
        if (/\$\{|:\s*[*!]/.test(line)) {
            result.push(null);
            continue;
        }
        const image =
            /^\s+image:\s*["']?([\w./:-]+)(?:@sha256:[\da-f]+)?["']?\s*(?:#.*)?$/.exec(
                line
            )?.[1];
        if (!image) continue;
        const base = image
            .replace(/:[^/]*$/, '')
            .split('/')
            .at(-1);
        const engine = {
            postgres: 'postgresql',
            mysql: 'mysql',
            mariadb: 'mariadb',
            cockroach: 'cockroachdb',
            'oracle-free': 'oracle',
            server: image.includes('mssql/')
                ? 'sql_server'
                : image.includes('clickhouse/')
                  ? 'clickhouse'
                  : undefined,
            'clickhouse-server': 'clickhouse',
        }[base];
        if (engine) result.push(engine);
    }
    return result;
}

const directory = (name) => name.slice(0, name.lastIndexOf('/') + 1);
const configRoot = (name) =>
    name.endsWith('.prisma')
        ? directory(name).replace(/prisma\/$/, '')
        : directory(name);

export function detectDatabase(input, source) {
    if (source.databaseType) return source;
    const entries = [];
    for (const [name, text] of input) {
        if (
            !isDatabaseConfigFile(name) ||
            /(?:^|\/)(?:tests?|__tests__|fixtures?|examples?|docs?)(?:\/|$)/i.test(
                name
            )
        )
            continue;
        const root = configRoot(name);
        if (!source.files.every((file) => file.startsWith(root))) continue;
        const declared = declarations(name, text);
        const connector = !/(?:docker-)?compose(?:\.override)?\.ya?ml$/.test(
            name
        );
        const flexible =
            connector && declared.every((engine) => engine === 'mysql');
        // A MySQL connector can target MariaDB too; a fixed image can narrow it.
        const engines = declared.flatMap((engine) =>
            connector && engine === 'mysql' ? ['mysql', 'mariadb'] : [engine]
        );
        if (engines.length)
            entries.push({ root, path: name, engines, flexible });
    }
    // Prefer the selected service's configuration over an ancestor workspace.
    const depth = Math.max(-1, ...entries.map((entry) => entry.root.length));
    const scoped = entries.filter((entry) => entry.root.length === depth);
    // SQL is supplemental evidence only; never bypass a configured conflict or
    // an unresolved dynamic declaration by guessing from the SQL instead.
    if (!scoped.length)
        return {
            ...source,
            databaseDetection: detectDatabaseFromSQL(input, source),
        };
    const allEngines = [
        ...new Set(scoped.flatMap((entry) => entry.engines).filter(Boolean)),
    ].sort();
    const compatible = allEngines.filter((engine) =>
        scoped.every((entry) => entry.engines.includes(engine))
    );
    const hasDistinctDeclarations = scoped.some(
        (entry) =>
            !entry.flexible && new Set(entry.engines.filter(Boolean)).size > 1
    );
    const engines =
        compatible.length && !hasDistinctDeclarations ? compatible : allEngines;
    const unresolved = scoped.some((entry) => entry.engines.includes(null));
    const sql = detectDatabaseFromSQL(input, source);
    // An ancestor config may describe a sidecar rather than the selected SQL.
    // Disjoint strong SQL evidence requires a choice, never a silent override.
    const conflict =
        engines.length > 0 &&
        sql.engines.length > 0 &&
        !engines.some((engine) => sql.engines.includes(engine));
    return {
        ...source,
        databaseDetection: {
            status: conflict
                ? 'ambiguous'
                : engines.length === 1 && !unresolved
                  ? 'detected'
                  : engines.length > 1
                    ? 'ambiguous'
                    : 'unknown',
            engines: conflict
                ? [...new Set([...engines, ...sql.engines])].sort()
                : engines,
            // Never persist source text, URLs, credentials or unrecognized values.
            evidence: [
                ...scoped.map((entry) => ({
                    path: entry.path,
                    engines: [
                        ...new Set(
                            entry.engines.filter((engine) =>
                                Object.hasOwn(databaseEngines, engine)
                            )
                        ),
                    ],
                })),
                ...(conflict ? sql.evidence : []),
            ],
        },
    };
}
