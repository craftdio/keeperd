import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectSchemaSource } from './schema-replay.mjs';
import { resolveDatabaseType } from './database-replay.mjs';
import { detectDatabaseFromSQL } from './sql-database-detection.mjs';
import { detectDatabaseType } from '../../src/lib/data/sql-import/sql-dialect.js';
import { DatabaseSync } from 'node:sqlite';

const source = (sql, configs = {}) =>
    selectSchemaSource(
        new Map([['db/migration/001.sql', sql], ...Object.entries(configs)])
    );

test('uses the shared detector for distinctive SQL when no configuration identifies an engine', () => {
    for (const [sql, engine] of [
        [
            "SELECT pg_catalog.set_config('search_path', '', false); CREATE TABLE users(id int);",
            'postgresql',
        ],
        [
            'create table users(id int); alter table only users add primary key(id);',
            'postgresql',
        ],
        [
            'SET ANSI_NULLS ON; SET QUOTED_IDENTIFIER ON; CREATE TABLE [dbo].[users](id INT IDENTITY(1,1));',
            'sql_server',
        ],
        [
            'PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY);',
            'sqlite',
        ],
        ['create table users(id integer primary key autoincrement);', 'sqlite'],
        ['CREATE TABLE users(id NUMBER(10), name VARCHAR2(80));', 'oracle'],
    ]) {
        const detected = source(sql);
        assert.equal(resolveDatabaseType(detected), engine);
        assert.equal(detected.databaseDetection.status, 'detected');
        assert.deepEqual(
            detected.databaseDetection.evidence[0].path,
            'db/migration/001.sql'
        );
    }
});

test('keeps MySQL/MariaDB SQL ambiguous and reuses an explicit choice', () => {
    const detected = source(
        'CREATE TABLE users(id int AUTO_INCREMENT PRIMARY KEY) ENGINE=InnoDB;'
    );
    assert.equal(detectDatabaseType('AUTO_INCREMENT'), 'mysql');
    assert.deepEqual(detected.databaseDetection.engines, ['mariadb', 'mysql']);
    assert.throws(() => resolveDatabaseType(detected), {
        code: 'DATABASE_SELECTION_REQUIRED',
    });
    assert.equal(resolveDatabaseType(detected, 'mariadb'), 'mariadb');
});

test('does not turn weak interactive importer hints into a replay engine', () => {
    assert.equal(detectDatabaseType('BEGIN;'), 'sqlite');
    for (const sql of [
        'BEGIN; CREATE TABLE users(id int); END;',
        'CREATE TABLE users(id SERIAL PRIMARY KEY);',
        'CREATE TABLE users(data BLOB);',
        'CREATE TABLE users(id int); CREATE TRIGGER log_change BEGIN END;',
        'CREATE TABLE users(name NVARCHAR(80));',
    ])
        assert.throws(() => resolveDatabaseType(source(sql)), {
            code: 'DATABASE_SELECTION_REQUIRED',
        });
});

test('SQL data, comments, identifiers and routine bodies cannot inject engine evidence', () => {
    for (const sql of [
        'CREATE TABLE users(id int); -- PRAGMA foreign_keys=ON;\n',
        'CREATE TABLE users(id int); /* SET ANSI_NULLS ON; SET QUOTED_IDENTIFIER ON; */',
        "CREATE TABLE users(note text DEFAULT 'PRAGMA foreign_keys=ON;');",
        'CREATE TABLE users("PRAGMA foreign_keys=ON;" int);',
        'CREATE TABLE users(`PRAGMA foreign_keys=ON;` int);',
        'CREATE TABLE users([PRAGMA foreign_keys=ON;] int);',
        'CREATE TABLE users(id int); DO $fn$ BEGIN PRAGMA foreign_keys=ON; END; $fn$;',
        'CREATE TABLE users(id int); /* PRAGMA foreign_keys=ON;',
        "CREATE TABLE users(id int); SELECT 'PRAGMA foreign_keys=ON;",
    ])
        assert.throws(() => resolveDatabaseType(source(sql)), {
            code: 'DATABASE_SELECTION_REQUIRED',
        });
});

test('conflicting settings and SQL require a choice; SQL never resolves a dynamic configuration', () => {
    const sqlite = 'PRAGMA foreign_keys=ON; CREATE TABLE users(id int);';
    const conflict = source(sqlite, {
        'drizzle.config.ts': 'export default {dialect:"postgresql"};',
    });
    assert.equal(conflict.databaseDetection.status, 'ambiguous');
    assert.throws(() => resolveDatabaseType(conflict), {
        code: 'DATABASE_SELECTION_REQUIRED',
    });
    assert.equal(resolveDatabaseType(conflict, 'sqlite'), 'sqlite');
    for (const configs of [
        {
            'drizzle.config.ts':
                'export default {dialect:process.env.DIALECT};',
        },
        {
            'knexfile.js':
                'module.exports={development:{client:"pg"},test:{client:"sqlite3"}};',
        },
        { 'prisma/schema.prisma': 'datasource db {provider="mysql"}' },
    ])
        assert.throws(() => resolveDatabaseType(source(sqlite, configs)), {
            code: 'DATABASE_SELECTION_REQUIRED',
        });
});

test('a conflicting manual choice cannot override a single SQL detection', () => {
    const sql = 'CREATE TABLE users(id NUMBER(10), name VARCHAR2(80));';
    const db = new DatabaseSync(':memory:');
    try {
        db.exec(sql);
    } finally {
        db.close();
    }
    const inferred = source(sql);
    assert.equal(resolveDatabaseType(inferred), 'oracle');
    assert.throws(() => resolveDatabaseType(inferred, 'sqlite'), {
        code: 'DATABASE_TYPE_MISMATCH',
    });
});

test('mixed engine evidence requires a choice, including within a single file', () => {
    const pg =
        "SELECT pg_catalog.set_config('search_path', '', false); CREATE TABLE users(id int);";
    const sqlite = 'PRAGMA foreign_keys=ON; CREATE TABLE roles(id int);';
    for (const input of [
        new Map([
            ['db/migration/001.sql', pg],
            ['db/migration/002.sql', sqlite],
        ]),
        new Map([['db/migration/001.sql', `${pg}\n${sqlite}`]]),
    ]) {
        const detected = selectSchemaSource(input);
        assert.equal(detected.databaseDetection.status, 'ambiguous');
        assert.throws(() => resolveDatabaseType(detected), {
            code: 'DATABASE_SELECTION_REQUIRED',
        });
    }
});

test('nested SQL comments cannot inject an engine, but real SQL after them still counts', () => {
    const nested =
        'CREATE TABLE users(id int); /* outer /* inner */ ;PRAGMA foreign_keys=ON; */';
    for (const sql of [
        nested,
        nested.slice(0, -2),
        '/* outer /* inner */ PRAGMA foreign_keys=ON; */ CREATE TABLE users(id int);',
    ]) {
        assert.equal(source(sql).databaseDetection.status, 'unknown');
        assert.throws(() => resolveDatabaseType(source(sql)), {
            code: 'DATABASE_SELECTION_REQUIRED',
        });
    }
    assert.equal(
        resolveDatabaseType(source(nested + ' PRAGMA foreign_keys=ON;')),
        'sqlite'
    );
});

test('ambiguous backslash quoting fails closed and explicit PostgreSQL E strings remain opaque', () => {
    const ambiguous = String.raw`CREATE TABLE csv_format (escape_char char(1) DEFAULT '\', note text);
COMMENT ON TABLE csv_format IS 'mirrors the SQLite cache; PRAGMA foreign_keys = ON is set there';`;
    assert.equal(source(ambiguous).databaseDetection.status, 'unknown');
    assert.throws(() => resolveDatabaseType(source(ambiguous)), {
        code: 'DATABASE_SELECTION_REQUIRED',
    });
    assert.equal(
        resolveDatabaseType(source(ambiguous), 'postgresql'),
        'postgresql'
    );
    const escaped = String.raw`CREATE TABLE users (note text DEFAULT E'it\'s private; PRAGMA foreign_keys=ON;');`;
    assert.equal(source(escaped).databaseDetection.status, 'unknown');
    assert.equal(
        resolveDatabaseType(
            source(
                escaped +
                    " SELECT pg_catalog.set_config('search_path','',false);"
            )
        ),
        'postgresql'
    );
    assert.equal(
        resolveDatabaseType(
            source(
                String.raw`PRAGMA foreign_keys=ON; CREATE TABLE users(note text DEFAULT 'a\\b');`
            )
        ),
        'sqlite'
    );
});

test('reads only selected SQL and preserves no original SQL or credentials in evidence', () => {
    const sql =
        "PRAGMA foreign_keys=ON; CREATE TABLE users(note text DEFAULT 'mysql://alice:secret@private/db');";
    const input = new Map([
        ['api/schema.sql', sql],
        ['admin/schema.sql', 'SET ANSI_NULLS ON; SET QUOTED_IDENTIFIER ON;'],
    ]);
    const result = detectDatabaseFromSQL(input, { files: ['api/schema.sql'] });
    assert.equal(result.status, 'detected');
    assert.deepEqual(result.engines, ['sqlite']);
    assert.deepEqual(result.evidence, [
        { path: 'api/schema.sql', engines: ['sqlite'] },
    ]);
    assert.doesNotMatch(
        JSON.stringify(result),
        /alice|secret|private|CREATE|PRAGMA|admin/
    );
});
