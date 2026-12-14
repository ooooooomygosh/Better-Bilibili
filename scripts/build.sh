#!/usr/bin/env bash
# macOS / Linux wrapper; run npm ci --ignore-scripts before packaging.
set -euo pipefail
exec python3 "$(cd "$(dirname "$0")" && pwd)/build.py"
