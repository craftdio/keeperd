# KeepERD Homebrew promotion checks

The public tap, [craftdio/homebrew-keeperd](https://github.com/craftdio/homebrew-keeperd), owns the application URL/checksum, four private Node resources, executable wrapper and installed CLI/SQLite tests. This repository provides helpers for the macOS Git dependency policy. These development helpers are excluded from portable application archives.

## Validate a dependency-policy change

Start with an inspected formula from the public tap. The preparer writes a new output file and changes only `depends_on "git"` to `uses_from_macos "git"`. It rejects an existing output, ambiguous/nested dependencies and other formula classes. Preparing the result again is a no-op.

```sh
node --test tools/homebrew/*.test.mjs
node tools/homebrew/prepare-formula.mjs /path/to/reviewed/keeperd.rb /path/to/new/keeperd.rb
```

The formula continues to require GitHub CLI. On macOS it can use system/Command Line Tools Git; Linux retains its Homebrew Git dependency. This avoids replacing shared Homebrew Git unnecessarily during a KeepERD upgrade. It does not change global Git configuration, preferred executables or unrelated programs' Keychain permissions.

On disposable macOS GitHub Actions runners, the guarded helpers can inspect and install the exact candidate bytes:

```sh
sh tools/homebrew/check-dependencies.sh /path/to/new/keeperd.rb
sh tools/homebrew/formula-ci.sh install /path/to/new/keeperd.rb
sh tools/homebrew/formula-ci.sh test /path/to/new/keeperd.rb
```

These helpers require both `CI=true` and `GITHUB_ACTIONS=true` and must not be used to bypass normal installation against real user data. They register the qualified tap, compare candidate bytes and preserve Homebrew's trust checks. Unit tests use fake Homebrew commands and isolated temporary paths.

## Deliver an application release

Merge a validated source PR and publish the matching immutable version through this repository's release workflow. Then run the tap's maintainer-only updater with that version. It verifies the published archive/checksum and checks all four resources against the exact Node version before preparing a version branch. Retain its authorization, ARM64/Intel installation tests and final publication guard.

Review and merge the tap PR only after those checks pass. Users then run the documented `keeperd stop`, `brew update`, `brew upgrade craftdio/keeperd/keeperd`, version check and restart flow. Back up a real workspace before a maintainer upgrade and preserve the original server address/port. Never replace a user's installed formula by copying development candidates directly into its tap.

KeepERD's repository operations separately reset inherited GitHub credential helpers and use `gh auth git-credential`. They suppress inherited GUI askpass and terminal prompting so unavailable authentication can use the existing recovery UI. This does not suppress legitimate prompts from other applications, Homebrew or a separately upgraded credential helper.
