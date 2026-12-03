import type { DatabaseType } from '../../domain/database-type';
export declare function detectDatabaseType(
    sqlContent: string
): DatabaseType | null;
export declare function isPgDumpFormat(sqlContent: string): boolean;
export declare function isMySQLFormat(sqlContent: string): boolean;
export declare function isOracleFormat(sqlContent: string): boolean;
