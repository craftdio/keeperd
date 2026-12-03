#!/bin/sh
set -eu

# Candidate registration and installation are only for disposable CI runners.
if [ "${CI:-}" != true ] || [ "${GITHUB_ACTIONS:-}" != true ]; then
  echo 'Use candidate Formula registration only on a disposable GitHub Actions runner.' >&2
  exit 1
fi
if [ "$#" -ne 2 ]; then
  echo "Usage: $0 deps|deps-linux|install|test FORMULA" >&2
  exit 1
fi
ACTION=$1
case "$ACTION" in deps|deps-linux|install|test) ;; *) echo 'Unknown Formula action.' >&2; exit 1 ;; esac
SOURCE=$(CDPATH= cd "$(dirname "$2")" && pwd)/$(basename "$2")
test -f "$SOURCE"

HOMEBREW_NO_AUTO_UPDATE=1 brew tap craftdio/keeperd >&2
TAP_DIR=$(HOMEBREW_NO_AUTO_UPDATE=1 brew --repository craftdio/keeperd)
case "$TAP_DIR" in /*) ;; *) echo 'Homebrew returned a non-absolute tap directory.' >&2; exit 1 ;; esac
cp "$SOURCE" "$TAP_DIR/Formula/keeperd.rb"
cmp "$SOURCE" "$TAP_DIR/Formula/keeperd.rb" >&2

# Grant only the candidate formula on versions with explicit tap trust.
if HOMEBREW_NO_AUTO_UPDATE=1 brew help trust >/dev/null 2>&1; then
  HOMEBREW_NO_AUTO_UPDATE=1 brew trust --formula craftdio/keeperd/keeperd >&2
fi
case "$ACTION" in
  deps) HOMEBREW_NO_AUTO_UPDATE=1 brew deps --direct --formula craftdio/keeperd/keeperd ;;
  deps-linux) HOMEBREW_NO_AUTO_UPDATE=1 brew deps --direct --formula --os=linux craftdio/keeperd/keeperd ;;
  install) HOMEBREW_NO_AUTO_UPDATE=1 brew install --formula craftdio/keeperd/keeperd ;;
  test) HOMEBREW_NO_AUTO_UPDATE=1 brew test craftdio/keeperd/keeperd ;;
esac
