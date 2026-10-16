#!/usr/bin/env bash
# polyrepl SHELL helpers framework (RF-SH-005) — loaded by ShellBackend.preamble.
# Mirrors src/lua/helpers/* in spirit; tiny, safe, idempotent.
POLYREPL_HELPERS_VERSION=1
POLYREPL_FRAMEWORK_LOADED=1
llm_query() { echo "POLYREPL_LLM_QUERY:$1"; }
rlm_query() { echo "POLYREPL_RLM_QUERY:$1"; }
polyrepl_log() { echo "[shell-helper] $*"; }
polyrepl_safe_rm() {
  local p="$1"
  [[ -z "$p" || "$p" == "/" || "$p" == "$HOME" || "$p" == "." ]] && { echo "POLYREPL: refused unsafe rm target '$p'" >&2 ; return 1; }
  rm -rf -- "$p"
}
# Round-trip shopt options (audit P-08) — preserves globstar/dotglob/etc. across turns.
polyrepl_shopt_dump() { shopt -p 2>/dev/null | sed 's/^shopt -u /shopt -s /' || true; }
polyrepl_shopt_apply() { eval "$1" 2>/dev/null || true; }