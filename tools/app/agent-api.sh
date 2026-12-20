#!/usr/bin/env bash
# Thin CLI wrapper for the Spekin Agent API (tools/app/agent-api.mjs).
# Reads $SPEKIN_DATA/tailnet-token automatically and never prints the token value.
# Usage: tools/app/agent-api.sh <status|projects|stages|links|token-check|call|deploy-status> [args...]
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
exec node "$SCRIPT_DIR/agent-api.mjs" "$@"
