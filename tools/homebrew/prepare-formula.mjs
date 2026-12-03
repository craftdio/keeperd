import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// The public tap owns release URLs, checksums and runtime resources. Keep those
// bytes intact while applying the platform dependency policy before promotion.
export function prepareHomebrewFormula(source) {
    if (!/^class Keeperd < Formula\r?$/m.test(source))
        throw new Error('Expected the KeepERD Homebrew formula.');
    const dependencies = [
        ...source.matchAll(
            /^\s*(?:depends_on|uses_from_macos)\s+["']git["'].*$/gm
        ),
    ];
    if (dependencies.length !== 1)
        throw new Error('Expected exactly one explicit Git dependency.');
    const dependency = dependencies[0][0].trim();
    if (!/^ {2}(?:depends_on|uses_from_macos) "git"\r?$/m.test(source))
        throw new Error('Git dependency must be declared at the formula root.');
    if (dependency === 'uses_from_macos "git"') return source;
    if (dependency !== 'depends_on "git"')
        throw new Error(
            'Unsupported Git dependency; review it before promotion.'
        );
    return source.replace(/^ {2}depends_on "git"/m, '  uses_from_macos "git"');
}

export function main(args = process.argv.slice(2)) {
    if (args.length !== 2)
        throw new Error('Usage: node prepare-formula.mjs INPUT OUTPUT');
    const [input, output] = args.map((file) => path.resolve(file));
    if (input === output)
        throw new Error('Use a separate output file; input is never modified.');
    const prepared = prepareHomebrewFormula(readFileSync(input, 'utf8'));
    writeFileSync(output, prepared, { flag: 'wx' });
}

if (
    process.argv[1] &&
    path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    try {
        main();
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
