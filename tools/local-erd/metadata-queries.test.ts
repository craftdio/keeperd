import { expect, test } from 'vitest';
import { importMetadataScripts } from '../../src/lib/data/import-metadata/scripts/scripts';
import queries from './metadata-queries.mjs';
import {
    getOracleDBQuery,
    oracleDBQuery,
} from '../../src/lib/data/import-metadata/scripts/oracle-script';

test('release CLI queries match the existing ChartDB metadata scripts', () => {
    expect(queries).toEqual({
        ...Object.fromEntries(
            Object.entries(importMetadataScripts)
                .filter(
                    ([engine]) => !['generic', 'postgresql'].includes(engine)
                )
                .map(([engine, query]) => [engine, query()])
        ),
        oracle: getOracleDBQuery({ includeDefaults: true }),
    });
});

test('Oracle interactive imports avoid a dictionary column absent from 19c while replay preserves defaults', () => {
    expect(oracleDBQuery).not.toMatch(/\bdata_default_vc\b/i);
    expect(oracleDBQuery).toContain(
        `KEY 'default'                  VALUE '""' FORMAT JSON`
    );
    expect(queries.oracle).toMatch(/KEY 'default'\s+VALUE data_default_vc/);
    expect(queries.oracle).toMatch(
        /KEY 'default_length'\s+VALUE default_length/
    );
});
