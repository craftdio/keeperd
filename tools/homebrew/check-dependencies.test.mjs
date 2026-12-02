import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
    existsSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const checker = fileURLToPath(
    new URL('./check-dependencies.sh', import.meta.url)
);
const helper = fileURLToPath(new URL('./formula-ci.sh', import.meta.url));
function fixture(t) {
    const root = realpathSync(
        mkdtempSync(path.join(os.tmpdir(), 'keeperd-dependencies-'))
    );
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const bin = path.join(root, 'bin');
    mkdirSync(bin);
    const relative = 'input with spaces/Formula/keeperd.rb';
    mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    writeFileSync(path.join(root, relative), 'exact candidate bytes\n');
    const trace = path.join(root, 'trace');
    const tap = path.join(root, 'tap with spaces');
    const scripts = {
        uname: '#!/bin/sh\necho Darwin\n',
        brew: `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "$KEEPERD_DEPENDENCY_TRACE"
case "$1" in
  tap) mkdir -p "$KEEPERD_FAKE_TAP/Formula"; exit 0 ;;
  --repository) if [ "\${KEEPERD_RELATIVE_TAP:-0}" = 1 ]; then echo relative/tap; else printf '%s\\n' "$KEEPERD_FAKE_TAP"; fi; exit 0 ;;
  help) test "\${KEEPERD_HAS_TRUST:-1}" = 1; exit ;;
  trust) test "$2" = --formula; test "$3" = craftdio/keeperd/keeperd; exit 0 ;;
esac
for argument do FORMULA=$argument; done
test "$FORMULA" = craftdio/keeperd/keeperd
cmp "$KEEPERD_CANDIDATE" "$KEEPERD_FAKE_TAP/Formula/keeperd.rb"
case "$1" in
  deps)
    case " $* " in
      *' --os=linux '*) printf 'gh\\n'; if [ "\${KEEPERD_MISSING_LINUX_GIT:-0}" != 1 ]; then printf 'git\\n'; fi ;;
      *) printf 'gh\\n'; if [ "\${KEEPERD_SHARED_MAC_GIT:-0}" = 1 ]; then printf 'git\\n'; fi ;;
    esac ;;
  install|test) exit 0 ;;
  *) exit 42 ;;
esac
`,
    };
    for (const [name, content] of Object.entries(scripts)) {
        const file = path.join(bin, name);
        writeFileSync(file, content);
        chmodSync(file, 0o755);
    }
    const run = (script, args, extra) =>
        spawnSync('/bin/sh', [script, ...args], {
            cwd: root,
            env: {
                PATH: `${bin}:/usr/bin:/bin`,
                HOME: root,
                CI: 'true',
                GITHUB_ACTIONS: 'true',
                KEEPERD_DEPENDENCY_TRACE: trace,
                KEEPERD_FAKE_TAP: tap,
                KEEPERD_CANDIDATE: path.join(root, relative),
                ...extra,
            },
            encoding: 'utf8',
            timeout: 15000,
        });
    return {
        root,
        relative,
        trace,
        tap,
        run: (extra = {}) => run(checker, [relative], extra),
        action: (action, extra = {}) => run(helper, [action, relative], extra),
    };
}

test('checks exact candidate bytes by qualified tap name for macOS and Linux, including paths with spaces', (t) => {
    const f = fixture(t);
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
    const trace = readFileSync(f.trace, 'utf8').trim().split('\n');
    assert.deepEqual(
        trace.filter((line) => line.startsWith('deps ')),
        [
            'deps --direct --formula craftdio/keeperd/keeperd',
            'deps --direct --formula --os=linux craftdio/keeperd/keeperd',
        ]
    );
    assert.ok(trace.includes('trust --formula craftdio/keeperd/keeperd'));
    assert.equal(
        readFileSync(path.join(f.tap, 'Formula/keeperd.rb'), 'utf8'),
        readFileSync(path.join(f.root, f.relative), 'utf8')
    );
});
test('rejects a shared macOS Git dependency for the intended reason', (t) => {
    const result = fixture(t).run({ KEEPERD_SHARED_MAC_GIT: '1' });
    assert.notEqual(result.status, 0);
    assert.match(
        result.stderr,
        /macOS formula must not depend on Homebrew Git/
    );
});
test('rejects a missing Linux Git dependency', (t) => {
    const result = fixture(t).run({ KEEPERD_MISSING_LINUX_GIT: '1' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Linux formula must retain git/);
});
test('installs and tests only the copied candidate under its qualified name', (t) => {
    const f = fixture(t);
    for (const action of ['install', 'test']) {
        const result = f.action(action);
        assert.equal(result.status, 0, result.stderr);
    }
    const trace = readFileSync(f.trace, 'utf8');
    assert.match(trace, /install --formula craftdio\/keeperd\/keeperd/);
    assert.match(trace, /test craftdio\/keeperd\/keeperd/);
});
test('rejects non-CI use before any Homebrew mutation', (t) => {
    const f = fixture(t);
    for (const extra of [{ CI: 'false' }, { GITHUB_ACTIONS: 'false' }]) {
        assert.notEqual(f.action('install', extra).status, 0);
        assert.equal(existsSync(f.trace), false);
    }
});
test('rejects a non-absolute tap directory and unknown actions', (t) => {
    const f = fixture(t);
    const result = f.run({ KEEPERD_RELATIVE_TAP: '1' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /non-absolute tap/);
    assert.doesNotMatch(readFileSync(f.trace, 'utf8'), /^deps /m);
    const other = fixture(t);
    assert.notEqual(other.action('remove').status, 0);
    assert.equal(existsSync(other.trace), false);
});
test('retains compatibility with Homebrew versions without a trust command', (t) => {
    const f = fixture(t);
    const result = f.run({ KEEPERD_HAS_TRUST: '0' });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(readFileSync(f.trace, 'utf8'), /^trust /m);
});
