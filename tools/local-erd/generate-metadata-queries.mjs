// Materialize ChartDB's existing queries for the dependency-free release CLI.
// Run after changing src/lib/data/import-metadata/scripts (checked by Vitest).
import { createServer } from 'vite';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { format } from 'prettier';

const server = await createServer({
    configFile: false,
    root: fileURLToPath(new URL('../..', import.meta.url)),
    resolve: {
        alias: { '@': fileURLToPath(new URL('../../src', import.meta.url)) },
    },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
});
try {
    const { importMetadataScripts } = await server.ssrLoadModule(
        '/src/lib/data/import-metadata/scripts/scripts.ts'
    );
    const queries = Object.fromEntries(
        Object.entries(importMetadataScripts)
            .filter(([engine]) => !['generic', 'postgresql'].includes(engine))
            .map(([engine, query]) => [engine, query()])
    );
    const { getOracleDBQuery } = await server.ssrLoadModule(
        '/src/lib/data/import-metadata/scripts/oracle-script.ts'
    );
    // The pinned replay image supports DATA_DEFAULT_VC; older interactive
    // imports retain the compatible default query.
    queries.oracle = getOracleDBQuery({ includeDefaults: true });
    writeFileSync(
        new URL('metadata-queries.mjs', import.meta.url),
        await format(
            `// Generated from ChartDB metadata scripts. Do not edit by hand.\nexport default ${JSON.stringify(queries, null, 4)};\n`,
            { parser: 'babel', singleQuote: true, tabWidth: 4 }
        )
    );
} finally {
    await server.close();
}
