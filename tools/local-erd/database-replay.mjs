import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import queries from './metadata-queries.mjs';
import { databaseEngines } from './database-engines.js';
import { normalizeMetadata } from './metadata-normalize.mjs';
import { SchemaReplayError } from './schema-replay.mjs';

export function resolveDatabaseType(source, requested) {
    if (requested && !Object.hasOwn(databaseEngines, requested))
        throw new SchemaReplayError(
            'DATABASE_TYPE_INVALID',
            '지원하는 DB 종류를 선택하세요.'
        );
    const configured =
        source.databaseType ??
        (['alembic', 'airflow-metadata'].includes(source.kind)
            ? 'postgresql'
            : undefined);
    const detected =
        source.databaseDetection?.status === 'detected' &&
        source.databaseDetection.engines.length === 1
            ? source.databaseDetection.engines[0]
            : undefined;
    const expected = configured ?? detected;
    if (requested && expected && requested !== expected) {
        const error = new SchemaReplayError(
            'DATABASE_TYPE_MISMATCH',
            `DB 종류 불일치: 선택 ${databaseEngines[requested]}, ${configured ? '실행 설정' : '자동 감지'} ${databaseEngines[expected]}. ${databaseEngines[expected]}로 변경해 다시 Sync하세요. 기존 ERD는 유지됩니다.`
        );
        error.databaseDetection = configured
            ? {
                  status: 'detected',
                  engines: [configured],
                  evidence: [
                      {
                          path: source.path ?? source.label ?? source.kind,
                          engines: [configured],
                      },
                  ],
              }
            : source.databaseDetection;
        error.schemaSelection = source.id;
        throw error;
    }
    const checked = (engine) => {
        if (
            source.runner === 'atlas' &&
            !['postgresql', 'mysql', 'mariadb'].includes(engine)
        )
            throw new SchemaReplayError(
                'SCHEMA_RUNNER_UNSUPPORTED',
                '이 DB의 공식 Atlas 재현은 아직 지원하지 않습니다. 기존 ERD는 유지됩니다.'
            );
        if (source.kind === 'flyway' && engine !== 'postgresql')
            throw new SchemaReplayError(
                'SCHEMA_RUNNER_UNSUPPORTED',
                '현재 Flyway 격리 실행기는 PostgreSQL만 지원합니다. 기존 ERD는 유지됩니다.'
            );
        return engine;
    };
    if (requested || configured) return checked(requested ?? configured);
    if (detected) return checked(detected);
    const error = new SchemaReplayError(
        'DATABASE_SELECTION_REQUIRED',
        source.databaseDetection?.status === 'ambiguous'
            ? 'DB 종류를 하나로 확정하지 못했습니다. 사용할 스키마 DB 종류를 선택하세요.'
            : 'DB 종류를 확실히 감지하지 못했습니다. 스키마 DB 종류를 한 번 선택하세요.'
    );
    error.databaseDetection = source.databaseDetection ?? {
        status: 'unknown',
        engines: [],
        evidence: [],
    };
    error.schemaSelection = source.id;
    throw error;
}

export const replayImages = {
    postgresql: 'postgres:17-alpine',
    mysql: 'mysql:8.4',
    mariadb: 'mariadb:11.4',
    sqlite: 'node:26.12.1-slim',
    sql_server: 'mcr.microsoft.com/mssql/server:2022-CU22-ubuntu-22.04',
    cockroachdb: 'cockroachdb/cockroach:v25.2.5',
    oracle: 'gvenzl/oracle-free:23.26.3-slim',
    clickhouse: 'clickhouse/clickhouse-server:25.8',
};

// Executed inside the isolated Node container, never on the user's filesystem.
const sqliteExecute = `
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
const db = new DatabaseSync(process.argv[1]);
db.exec('PRAGMA foreign_keys=ON');
const sql = readFileSync(0, 'utf8');
if (process.argv[2] === 'query') {
    console.log(db.prepare(sql).get().metadata_json_to_import);
} else db.exec(sql);
db.close();`;

export function createDatabaseRuntime({
    databaseType,
    container,
    run,
    environment = process.env,
}) {
    if (!Object.hasOwn(replayImages, databaseType))
        throw new Error('Unknown database engine');
    const password = `Ke!${randomBytes(18).toString('hex')}`;
    const docker = (args, input) => run('docker', args, input);
    let started = false;
    const network = databaseType === 'oracle' ? `${container}-network` : 'none';
    let networkCreated = false;
    const pg = (database, sql) =>
        docker(
            [
                'exec',
                '-i',
                container,
                'psql',
                '-X',
                '-qAt',
                '-v',
                'ON_ERROR_STOP=1',
                '-U',
                'postgres',
                '-d',
                database,
            ],
            sql
        );
    const oracle = (database, sql) => {
        const output = docker(
            [
                'exec',
                '-i',
                container,
                'sqlplus',
                '-s',
                '-L',
                `${database.toUpperCase()}/${password}@//localhost/FREEPDB1`,
            ],
            `WHENEVER OSERROR EXIT FAILURE\nWHENEVER SQLERROR EXIT SQL.SQLCODE\nSET SQLBLANKLINES ON\nSET DEFINE OFF\nSET HEADING OFF\nSET FEEDBACK OFF\nSET PAGESIZE 0\nSET LINESIZE 32767\nSET LONG 20000000\nSET LONGCHUNKSIZE 32767\nSET TRIMSPOOL ON\nSET VERIFY OFF\n${sql}\nEXIT\n`
        );
        // SQL*Plus command errors (SP2) do not trigger WHENEVER SQLERROR.
        if (/^(?:SP2|ORA)-\d+:/m.test(output))
            throw new Error('Oracle rejected the SQL script');
        return output;
    };
    const sqlServer = (database, sql) =>
        docker(
            [
                'exec',
                '-i',
                '-e',
                `SQLCMDPASSWORD=${password}`,
                container,
                '/opt/mssql-tools18/bin/sqlcmd',
                '-S',
                'localhost',
                '-U',
                'sa',
                '-C',
                '-b',
                '-r',
                '1',
                '-h',
                '-1',
                '-y',
                '0',
                '-w',
                '65535',
                '-d',
                database,
            ],
            `SET NOCOUNT ON;\n${sql}\nGO\n`
        );
    const cockroach = (database, sql, query = false) => {
        // Cockroach's interactive stdin shell does not reliably terminate under
        // docker exec. Use its file runner without placing SQL in process args.
        docker(
            [
                'exec',
                '-i',
                container,
                'sh',
                '-c',
                'cat > /tmp/keeperd-replay.sql',
            ],
            sql
        );
        return docker(
            [
                'exec',
                '-i',
                container,
                'cockroach',
                'sql',
                '--insecure',
                `--url=postgresql://root@localhost:26257/${database}?sslmode=disable&connect_timeout=3`,
                ...(query ? ['--format=csv'] : []),
                '--file=/tmp/keeperd-replay.sql',
            ],
            sql
        );
    };
    const execute = (database, sql, query = false) => {
        if (!/^[a-zA-Z0-9_-]+$/.test(database))
            throw new Error('Invalid replay database name');
        switch (databaseType) {
            case 'postgresql':
                return docker(
                    [
                        'exec',
                        '-i',
                        container,
                        'psql',
                        '-X',
                        '-q',
                        '-v',
                        'ON_ERROR_STOP=1',
                        '-U',
                        'postgres',
                        '-d',
                        database,
                    ],
                    sql
                );
            case 'mysql':
            case 'mariadb':
                return docker(
                    [
                        'exec',
                        '-i',
                        '-e',
                        `MYSQL_PWD=${password}`,
                        container,
                        databaseType === 'mysql' ? 'mysql' : 'mariadb',
                        '--user=root',
                        '--batch',
                        '--raw',
                        '--skip-column-names',
                        '--binary-mode',
                        '--protocol=tcp',
                        '--host=127.0.0.1',
                        '--connect-timeout=3',
                        '--default-character-set=utf8mb4',
                        `--database=${database}`,
                    ],
                    sql
                );
            case 'sqlite':
                return docker(
                    [
                        'exec',
                        '-i',
                        container,
                        'node',
                        '--disable-warning=ExperimentalWarning',
                        '--input-type=module',
                        '-e',
                        sqliteExecute,
                        `/tmp/${database}.sqlite`,
                        query ? 'query' : 'exec',
                    ],
                    sql
                );
            case 'sql_server':
                return sqlServer(database, sql);
            case 'cockroachdb':
                return cockroach(database, sql, query);
            case 'oracle':
                return oracle(database, sql);
            case 'clickhouse':
                return docker(
                    [
                        'exec',
                        '-i',
                        container,
                        'clickhouse-client',
                        '--host=127.0.0.1',
                        `--database=${database}`,
                        '--multiquery',
                        '--format=TSVRaw',
                    ],
                    sql
                );
        }
    };
    return {
        container,
        databaseType,
        network,
        async start() {
            const oracleSubnet = environment.KEEPERD_ORACLE_SUBNET;
            if (databaseType === 'oracle' && oracleSubnet) {
                const match = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/.exec(
                    oracleSubnet
                );
                const parts = match?.slice(1).map(Number);
                if (
                    !parts ||
                    parts.slice(0, 4).some((n) => n > 255) ||
                    parts[4] < 24 ||
                    parts[4] > 30 ||
                    !(
                        parts[0] === 10 ||
                        (parts[0] === 172 &&
                            parts[1] >= 16 &&
                            parts[1] <= 31) ||
                        (parts[0] === 192 && parts[1] === 168)
                    )
                )
                    throw new SchemaReplayError(
                        'DATABASE_NETWORK_INVALID',
                        'KEEPERD_ORACLE_SUBNET에는 사용하지 않는 사설 IPv4 /24~ /30 서브넷을 지정하세요.'
                    );
            }
            // SQL Server's supported Linux container architecture is x86-64.
            if (databaseType === 'sql_server') {
                if (environment.KEEPERD_ACCEPT_SQLSERVER_EULA !== 'Y')
                    throw new SchemaReplayError(
                        'DATABASE_LICENSE_REQUIRED',
                        'SQL Server 사용 약관을 확인하고 KEEPERD_ACCEPT_SQLSERVER_EULA=Y로 서버를 시작하세요.'
                    );
                const architecture = docker([
                    'info',
                    '--format',
                    '{{.Architecture}}',
                ]).trim();
                if (!['x86_64', 'amd64'].includes(architecture))
                    throw new SchemaReplayError(
                        'DATABASE_PLATFORM_UNSUPPORTED',
                        'SQL Server Sync에는 x86-64 Docker 실행 환경이 필요합니다.'
                    );
            }
            const memory =
                databaseType === 'oracle'
                    ? '3g'
                    : ['sql_server', 'cockroachdb'].includes(databaseType)
                      ? '2g'
                      : ['cockroachdb', 'clickhouse'].includes(databaseType)
                        ? '1g'
                        : '512m';
            const env =
                {
                    postgresql: ['POSTGRES_HOST_AUTH_METHOD=trust'],
                    mysql: [`MYSQL_ROOT_PASSWORD=${password}`],
                    mariadb: [`MARIADB_ROOT_PASSWORD=${password}`],
                    sql_server: [
                        'ACCEPT_EULA=Y',
                        'MSSQL_PID=Developer',
                        `MSSQL_SA_PASSWORD=${password}`,
                    ],
                    oracle: [`ORACLE_PASSWORD=${password}`],
                }[databaseType] ?? [];
            const command =
                {
                    sqlite: ['node', '-e', 'setInterval(() => {}, 60000)'],
                    cockroachdb: [
                        'start-single-node',
                        '--insecure',
                        '--store=type=mem,size=640MiB',
                        '--cache=64MiB',
                        '--max-sql-memory=128MiB',
                    ],
                    clickhouse: [
                        '--',
                        '--listen_host=127.0.0.1',
                        '--background_schedule_pool_size=16',
                        '--background_message_broker_schedule_pool_size=4',
                        '--background_distributed_schedule_pool_size=4',
                        '--tables_loader_foreground_pool_size=2',
                        '--tables_loader_background_pool_size=2',
                    ],
                }[databaseType] ?? [];
            // Oracle CSS requires a private interface even in a single instance.
            // An internal bridge gives it an IP without external routing or peers.
            if (network !== 'none') {
                networkCreated = true;
                docker([
                    'network',
                    'create',
                    '--internal',
                    '--driver',
                    'bridge',
                    ...(oracleSubnet ? [`--subnet=${oracleSubnet}`] : []),
                    network,
                ]);
            }
            // No host mounts, published ports, external routing, or Docker socket.
            started = true;
            docker([
                'run',
                '-d',
                '--name',
                container,
                '--network',
                network,
                `--memory=${memory}`,
                '--cpus=1',
                databaseType === 'clickhouse'
                    ? '--pids-limit=2048'
                    : '--pids-limit=512',
                ...(databaseType === 'oracle' ? ['--shm-size=1g'] : []),
                ...env.flatMap((value) => ['-e', value]),
                replayImages[databaseType],
                ...command,
            ]);
            for (let attempt = 0; ; attempt++) {
                try {
                    switch (databaseType) {
                        case 'postgresql':
                            docker([
                                'exec',
                                container,
                                'pg_isready',
                                '-h',
                                '127.0.0.1',
                                '-U',
                                'postgres',
                            ]);
                            break;
                        case 'mysql':
                            execute('mysql', 'SELECT 1;');
                            break;
                        case 'mariadb':
                            execute('mysql', 'SELECT 1;');
                            break;
                        case 'sqlite':
                            execute('ready', 'SELECT 1;');
                            break;
                        case 'sql_server':
                            sqlServer('master', 'SELECT 1;');
                            break;
                        case 'cockroachdb':
                            cockroach('defaultdb', 'SELECT 1;');
                            break;
                        case 'oracle':
                            oracle('system', 'SELECT 1 FROM dual;');
                            break;
                        case 'clickhouse':
                            execute('default', 'SELECT 1;');
                            break;
                    }
                    return;
                } catch (error) {
                    let running = false;
                    try {
                        running =
                            docker([
                                'inspect',
                                '--format',
                                '{{.State.Running}}',
                                container,
                            ]).trim() === 'true';
                    } catch {
                        /* A failed --rm container may already have exited. */
                    }
                    if (
                        !running ||
                        attempt >= (databaseType === 'oracle' ? 179 : 59)
                    )
                        throw new SchemaReplayError(
                            'DATABASE_START_FAILED',
                            `${databaseEngines[databaseType]} 시작을 확인하지 못했습니다. Docker 자원과 실행 환경을 확인하세요.`,
                            { cause: error }
                        );
                    await new Promise((resolve) => setTimeout(resolve, 1000));
                }
            }
        },
        connectionUrl(database) {
            if (!/^[a-zA-Z0-9_-]+$/.test(database))
                throw new Error('Invalid replay database name');
            switch (databaseType) {
                case 'postgresql':
                    return `postgres://postgres@localhost:5432/${database}?sslmode=disable`;
                case 'mysql':
                case 'mariadb':
                    return `${databaseType === 'mariadb' ? 'maria' : 'mysql'}://root:${encodeURIComponent(password)}@localhost:3306/${database}`;
                case 'cockroachdb':
                    return `crdb://root@localhost:26257/${database}?sslmode=disable`;
                default:
                    throw new SchemaReplayError(
                        'SCHEMA_RUNNER_UNSUPPORTED',
                        '이 DB의 공식 Atlas 재현은 아직 지원하지 않습니다. SQL 입력을 명시적으로 선택하세요.'
                    );
            }
        },
        createDatabase(database) {
            if (!/^[a-zA-Z0-9_-]+$/.test(database))
                throw new Error('Invalid replay database name');
            switch (databaseType) {
                case 'postgresql':
                    return docker([
                        'exec',
                        container,
                        'createdb',
                        '-U',
                        'postgres',
                        database,
                    ]);
                case 'mysql':
                case 'mariadb':
                    return execute('mysql', `CREATE DATABASE \`${database}\`;`);
                case 'sqlite':
                    return execute(database, 'PRAGMA foreign_keys=ON;');
                case 'sql_server':
                    return sqlServer(
                        'master',
                        `CREATE DATABASE [${database}];`
                    );
                case 'cockroachdb':
                    return cockroach(
                        'defaultdb',
                        `CREATE DATABASE "${database}";`
                    );
                case 'oracle':
                    return oracle(
                        'system',
                        `CREATE USER "${database.toUpperCase()}" IDENTIFIED BY "${password}";\nGRANT CONNECT, RESOURCE, UNLIMITED TABLESPACE, CREATE VIEW, CREATE SYNONYM, CREATE MATERIALIZED VIEW TO "${database.toUpperCase()}";`
                    );
                case 'clickhouse':
                    return execute(
                        'default',
                        `CREATE DATABASE \`${database}\`;`
                    );
            }
        },
        execute,
        introspect(database) {
            if (databaseType === 'postgresql')
                return JSON.parse(
                    pg(
                        database,
                        readFileSync(
                            new URL('introspect.sql', import.meta.url),
                            'utf8'
                        )
                    )
                );
            let sql = queries[databaseType];
            if (databaseType === 'oracle') sql = `${sql.trimEnd()};`;
            let output = execute(database, sql, true).trim();
            if (databaseType === 'cockroachdb') {
                const csv = output.slice(output.indexOf('\n') + 1).trim();
                output = csv.startsWith('"')
                    ? csv.slice(1, -1).replaceAll('""', '"')
                    : csv;
            }
            if (['sql_server', 'oracle'].includes(databaseType))
                output = output.replace(/[\r\n]/g, '');
            const metadata = JSON.parse(output);
            // Oracle JSON_ARRAYAGG returns NULL for an empty result set.
            if (databaseType === 'oracle')
                for (const name of [
                    'tables',
                    'columns',
                    'indexes',
                    'pk_info',
                    'fk_info',
                    'views',
                ])
                    metadata[name] ??= [];
            if (
                databaseType === 'oracle' &&
                metadata.columns.some((c) => c.default_length > 4000)
            )
                throw new SchemaReplayError(
                    'SCHEMA_METADATA_UNSUPPORTED',
                    'Oracle의 4,000바이트를 넘는 기본값은 현재 정확히 추출할 수 없습니다. 기존 ERD는 유지됩니다.'
                );
            return normalizeMetadata(metadata, { databaseType, database });
        },
        stop() {
            let cleanupError;
            if (started) {
                try {
                    docker(['rm', '-f', '-v', container]);
                } catch (error) {
                    if (!/no such container/i.test(`${error.stderr ?? ''}`))
                        cleanupError = error;
                }
                if (!cleanupError) started = false;
            }
            if (networkCreated) {
                try {
                    docker(['network', 'rm', network]);
                    networkCreated = false;
                } catch (error) {
                    if (
                        /no such network|network .* not found/i.test(
                            `${error.stderr ?? ''}`
                        )
                    )
                        networkCreated = false;
                    else cleanupError ??= error;
                }
            }
            if (cleanupError) throw cleanupError;
        },
    };
}
