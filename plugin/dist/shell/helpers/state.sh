#!/usr/bin/env bash
# SHREPL state helpers (RF-SH-010) — AGENT_STATE associative-array accessors.
# Loaded at session start from src/shell/helpers/*.sh (glob order).

# Set an AGENT_STATE key to a value.
state_set() { AGENT_STATE["$1"]="$2"; }
# Read an AGENT_STATE key (empty string when absent).
state_get() { printf '%s' "${AGENT_STATE[$1]:-}"; }
# True when the AGENT_STATE key exists.
state_has() { [[ -n "${AGENT_STATE[$1]+x}" ]]; }
# Remove an AGENT_STATE key.
state_remove() { unset "AGENT_STATE[$1]"; }
# List every AGENT_STATE key, one per line.
state_keys() { printf '%s\n' "${!AGENT_STATE[@]}"; }
