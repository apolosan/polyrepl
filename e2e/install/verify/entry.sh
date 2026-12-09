#!/usr/bin/env bash
# Dispatch to the per-host verifier. Any failure exits non-zero so `docker run` fails.
set -euo pipefail
mkdir -p /work
case "${AGENT:?AGENT is required}" in
  pi) exec node /verify/pi.mjs ;;
  claude) exec node /verify/claude.mjs ;;
  opencode) exec node /verify/opencode.mjs ;;
  *) echo "unsupported AGENT=$AGENT" >&2; exit 2 ;;
esac
