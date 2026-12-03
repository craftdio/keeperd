#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
  echo "Usage: $0 FORMULA" >&2
  exit 1
fi
# A path such as input/Formula/keeperd.rb is otherwise parsed as a tap name.
FORMULA=$(CDPATH= cd "$(dirname "$1")" && pwd)/$(basename "$1")
if [ "$(uname -s)" != Darwin ]; then
  echo 'Run this check on macOS; Linux dependencies are queried with --os=linux.' >&2
  exit 1
fi

SCRIPT_DIR=$(CDPATH= cd "$(dirname "$0")" && pwd)
# Resolve the exact candidate by its registered name on the disposable runner.
MAC_DEPS=$(sh "$SCRIPT_DIR/formula-ci.sh" deps "$FORMULA")
if printf '%s\n' "$MAC_DEPS" | grep -Eq '(^|/)git$'; then
  echo 'macOS formula must not depend on Homebrew Git.' >&2
  exit 1
fi
if ! printf '%s\n' "$MAC_DEPS" | grep -Eq '(^|/)gh$'; then
  echo 'macOS formula must retain GitHub CLI.' >&2
  exit 1
fi

LINUX_DEPS=$(sh "$SCRIPT_DIR/formula-ci.sh" deps-linux "$FORMULA")
for DEPENDENCY in git gh; do
  if ! printf '%s\n' "$LINUX_DEPS" | grep -Eq "(^|/)$DEPENDENCY\$"; then
    echo "Linux formula must retain $DEPENDENCY." >&2
    exit 1
  fi
done

/usr/bin/git --version
echo 'Dependency policy passed: macOS uses system Git; Linux retains git; both retain gh.'
