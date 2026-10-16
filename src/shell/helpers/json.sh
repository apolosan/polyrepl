#!/usr/bin/env bash
# SHREPL JSON helpers (RF-SH-005) — best-effort string encoding without new deps.
# Uses python3 when present (exact JSON escaping); falls back to a minimal sed pass.
json_encode_string() {
  if command -v python3 >/dev/null 2>&1; then
    printf '%s' "$1" | python3 -c 'import json,sys; sys.stdout.write(json.dumps(sys.stdin.read()))'
    return $?
  fi
  printf '"%s"' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}
json_decode_string() {
  if command -v python3 >/dev/null 2>&1; then
    printf '%s' "$1" | python3 -c 'import json,sys; sys.stdout.write(json.load(sys.stdin))'
    return $?
  fi
  # Minimal fallback: strip the wrapping quotes only.
  local s="$1"; s="${s#\"}"; s="${s%\"}"; printf '%s' "$s"
}
