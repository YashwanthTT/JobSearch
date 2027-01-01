#!/usr/bin/env bash
# Ensure the dedicated terminal-browser pane exists on the right side of this Rex pane.
# Usage: ops/browser-pane.sh [url]
set -euo pipefail
cd "$(dirname "$0")/.."
if [ "${1:-}" != "" ]; then
  bun src/cli.ts browser-open "$1"
else
  bun src/cli.ts browser-open
fi
