// Shared by discovery, the local API and the Sync selector.
export const databaseEngines = {
    postgresql: 'PostgreSQL',
    mysql: 'MySQL',
    mariadb: 'MariaDB',
    sqlite: 'SQLite',
    sql_server: 'SQL Server',
    cockroachdb: 'CockroachDB',
    oracle: 'Oracle',
    clickhouse: 'ClickHouse',
};

export function databaseTypeFromUrl(value) {
    const protocol = /^([\w+]+):/.exec(value)?.[1]?.toLowerCase();
    const driver =
        protocol === 'docker'
            ? /^docker:\/\/([^/]+)/i.exec(value)?.[1]?.toLowerCase()
            : protocol;
    return {
        postgres: 'postgresql',
        postgresql: 'postgresql',
        mysql: 'mysql',
        maria: 'mariadb',
        mariadb: 'mariadb',
        sqlite: 'sqlite',
        sqlite3: 'sqlite',
        sqlserver: 'sql_server',
        mssql: 'sql_server',
        cockroach: 'cockroachdb',
        cockroachdb: 'cockroachdb',
        crdb: 'cockroachdb',
        oracle: 'oracle',
        clickhouse: 'clickhouse',
    }[driver];
}
