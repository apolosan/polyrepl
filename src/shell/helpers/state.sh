#!/usr/bin/env bash
# SHREPL state helpers (RF-SH-010) — AGENT_STATE associative-array accessors.
# Loaded at session start from src/shell/helpers/*.sh (glob order).
state_set() { AGENT_STATE["$1"]="$2"; }
state_get() { printf '%s' "${AGENT_STATE[$1]:-}"; }
state_has() { [[ -n "${AGENT_STATE[$1]+x}" ]]; }
state_remove() { unset "AGENT_STATE[$1]"; }
state_keys() { printf '%s\n' "${!AGENT_STATE[@]}"; }
