import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { main, prepareHomebrewFormula } from './prepare-formula.mjs';

const original = `class Keeperd < Formula
  url "https://github.com/craftdio/keeperd/releases/download/v0.1.4/keeperd-v0.1.4.tar.gz"
  sha256 "published-archive-checksum"
  depends_on "gh"
  depends_on "git"
  on_macos do
    on_arm do
      resource "node-runtime" do
        url "https://nodejs.org/dist/v26.12.1/node-v26.12.1-darwin-arm64.tar.gz"
        sha256 "official-runtime-checksum"
      end
    end
  end
  test do
    system libexec/"node-runtime/bin/node", "workspace.mjs"
  end
end
`;

test('changes only the shared Git dependency and preserves release/runtime/test bytes', () => {
    const prepared = prepareHomebrewFormula(original);
    assert.equal(
        prepared.replace('uses_from_macos "git"', 'depends_on "git"'),
        original
    );
    assert.equal(prepareHomebrewFormula(prepared), prepared);
});

test('preserves CRLF input and is idempotent', () => {
    const input = original.replaceAll('\n', '\r\n');
    const prepared = prepareHomebrewFormula(input);
    assert.equal(
        prepared.replace('uses_from_macos "git"', 'depends_on "git"'),
        input
    );
    assert.equal(prepareHomebrewFormula(prepared), prepared);
});

test('rejects a missing, duplicated, nested or differently configured Git dependency', () => {
    for (const source of [
        original.replace('class Keeperd', 'class Different'),
        original.replace('  depends_on "git"\n', ''),
        original.replace(
            '  depends_on "git"',
            '  depends_on "git"\n  uses_from_macos "git"'
        ),
        original.replace('  depends_on "git"', '  depends_on "git" => :build'),
        original.replace('  depends_on "git"', '    depends_on "git"'),
    ])
        assert.throws(() => prepareHomebrewFormula(source));
});

test('CLI preserves the input, refuses existing outputs and leaves no output on validation failure', (t) => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'keeperd-formula-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const input = path.join(directory, 'input.rb');
    const output = path.join(directory, 'output.rb');
    writeFileSync(input, original);
    assert.throws(() => main([]), /Usage/);
    assert.throws(() => main([input, input]), /separate output/);
    main([input, output]);
    assert.equal(readFileSync(input, 'utf8'), original);
    assert.equal(
        readFileSync(output, 'utf8'),
        prepareHomebrewFormula(original)
    );
    assert.throws(() => main([input, output]), /EEXIST/);
    rmSync(output);
    writeFileSync(input, 'invalid formula');
    assert.throws(() => main([input, output]), /Expected/);
    assert.throws(() => readFileSync(output), /ENOENT/);
});
