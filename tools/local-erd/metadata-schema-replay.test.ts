import { test, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createDatabaseRuntime } from './database-replay.mjs';
import { DatabaseMetadataSchema } from '../../src/lib/data/import-metadata/metadata-types/database-metadata';

test.skipIf(
    !process.env.KEEPERD_DATABASE_TEST?.split(',').includes('cockroachdb')
)(
    'real CockroachDB metadata remains valid for the existing ChartDB import schema without table comments',
    async () => {
        let metadata: unknown;
        const run = (command: string, args: string[], input?: string) => {
            const output = execFileSync(command, args, {
                input,
                encoding: 'utf8',
                timeout: 180000,
                maxBuffer: 32 * 1024 * 1024,
                stdio: ['pipe', 'pipe', 'pipe'],
            });
            if (args.includes('--format=csv')) {
                const csv = output.slice(output.indexOf('\n') + 1).trim();
                metadata = JSON.parse(
                    csv.startsWith('"')
                        ? csv.slice(1, -1).replaceAll('""', '"')
                        : csv
                );
            }
            return output;
        };
        const runtime = createDatabaseRuntime({
            databaseType: 'cockroachdb',
            container: `keeperd-schema-test-${process.pid}-${randomUUID().slice(0, 8)}`,
            run,
        });
        try {
            await runtime.start();
            runtime.createDatabase('keeperd_schema');
            runtime.execute(
                'keeperd_schema',
                'CREATE TABLE example(id int PRIMARY KEY, note varchar(80));'
            );
            runtime.introspect('keeperd_schema');
            const parsed = DatabaseMetadataSchema.safeParse(metadata);
            expect(
                parsed.success,
                parsed.success ? undefined : JSON.stringify(parsed.error.issues)
            ).toBe(true);
            if (parsed.success) {
                expect(parsed.data.tables).toHaveLength(1);
                expect(parsed.data.tables[0].comment).toBe('');
                const invalid = {
                    ...parsed.data,
                    tables: parsed.data.tables.map((t) => ({
                        ...t,
                        comment: null,
                    })),
                };
                expect(DatabaseMetadataSchema.safeParse(invalid).success).toBe(
                    false
                );
            }
            runtime.execute(
                'keeperd_schema',
                `COMMENT ON TABLE example IS 'A "quoted" table'; COMMENT ON COLUMN example.note IS 'A "quoted" column';`
            );
            runtime.introspect('keeperd_schema');
            const withComment = DatabaseMetadataSchema.parse(metadata);
            expect(withComment.tables).toHaveLength(1);
            expect(withComment.tables[0].comment).toBe('A "quoted" table');
            expect(
                withComment.columns.find((c) => c.name === 'note')?.comment
            ).toBe('A "quoted" column');
        } finally {
            runtime.stop();
        }
    },
    400000
);
