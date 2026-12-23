#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$PWD/.venv/bin:$PATH"

npm run --silent lint
for file in extension/src/*.js extension/ui/*.js; do
    node --check "$file"
done
echo "ESLint and JavaScript syntax passed"

mkdir -p dist
if ! npm test > dist/unit.log 2>&1; then
    cat dist/unit.log
    exit 1
fi
tail -n 8 dist/unit.log
python3 scripts/checksums.py

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
./scripts/build.sh
cat dist/*.zip.sha256 > "$work/first"
./scripts/build.sh > /dev/null
cat dist/*.zip.sha256 | diff - "$work/first"
echo "Reproducible packages verified"

# Exercise the shipping JavaScript in isolation. Fixtures write beside their test files.
version=$(node -p "require('./extension/manifest.json').version")
python3 -m zipfile -e "dist/BiliThrottle-$version-store.zip" "$work/extension"
mkdir "$work/scripts"
cp scripts/browser-tests.py "$work/scripts/"
cp -R extension/tests "$work/extension/"
if ! python3 "$work/scripts/browser-tests.py" > dist/browser.log 2>&1; then
    # What the failing suites printed, and nothing else.
    awk '/^Running /{s=""} {s=s $0 ORS} /^FAILED /{printf "%s", s}' dist/browser.log
    tail -n 5 dist/browser.log
    exit 1
fi
echo "Packaged Chromium passed ($(grep -c '^Running ' dist/browser.log) suites)"
