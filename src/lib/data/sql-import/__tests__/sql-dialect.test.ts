import { describe, expect, it } from 'vitest';
import { detectDatabaseType } from '../index';
import {
    detectDatabaseType as sharedDetect,
    isPgDumpFormat,
    isMySQLFormat,
    isOracleFormat,
} from '../sql-dialect.js';
import { isMySQLFormat as mysqlDetect } from '../dialect-importers/mysql/mysql';
import { isOracleFormat as oracleDetect } from '../dialect-importers/oracle/oracle';
import { DatabaseType } from '@/lib/domain/database-type';

describe('shared ChartDB SQL detection', () => {
    it('keeps the existing import APIs backed by the same detector', () => {
        expect(detectDatabaseType).toBe(sharedDetect);
        expect(mysqlDetect).toBe(isMySQLFormat);
        expect(oracleDetect).toBe(isOracleFormat);
    });
    it.each([
        [
            "SELECT pg_catalog.set_config('search_path', '', false);",
            DatabaseType.POSTGRESQL,
        ],
        ['SET ANSI_NULLS ON;', DatabaseType.SQL_SERVER],
        ['CREATE TABLE users(id int AUTO_INCREMENT);', DatabaseType.MYSQL],
        ['PRAGMA foreign_keys=ON;', DatabaseType.SQLITE],
        ['CREATE TABLE users(name VARCHAR2(80));', DatabaseType.ORACLE],
        ['CREATE TABLE users(id int);', null],
        // Preserve the interactive import heuristic; Sync guards these weak signals separately.
        ['BEGIN; CREATE TABLE users(id int); END;', DatabaseType.SQLITE],
    ])('preserves interactive detection for %s', (sql, expected) => {
        expect(detectDatabaseType(sql)).toBe(expected);
    });
    it('keeps pg_dump parser selection available without importing a SQL parser', () => {
        expect(
            isPgDumpFormat('ALTER TABLE ONLY public.users ADD PRIMARY KEY(id);')
        ).toBe(true);
        expect(isPgDumpFormat('CREATE TABLE users(id int);')).toBe(false);
    });
});
