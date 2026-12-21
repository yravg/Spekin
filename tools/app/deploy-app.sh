#!/usr/bin/env bash
# Generalized per-app autodeploy CLI for any Spekin-linked app (~/.spekin/links/<id>.json).
# Usage: tools/app/deploy-app.sh <list|status|plan|deploy|stop|logs> [args...]
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
exec node "$SCRIPT_DIR/deploy-app.mjs" "$@"
