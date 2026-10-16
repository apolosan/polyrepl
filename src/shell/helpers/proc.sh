#!/usr/bin/env bash
# SHREPL process helpers (RF-SH-005 / SHREPL_PLAN passo 5) — process discovery and
# signalling without leaving the shell. Mirrors src/lua/helpers/proc.lua in spirit:
# every function is a thin, fail-early wrapper around the POSIX tools.

# Process table (pid + command), bounded by the optional limit (default 200).
proc_list() {
  local limit="${1:-200}"
  ps -eo pid=,comm= 2>/dev/null | head -n "$limit"
}

# True when the PID exists and is signalable.
proc_alive() {
  [[ -n "${1:-}" ]] && kill -0 "$1" 2>/dev/null
}

# Send a signal to a PID (signal name defaults to TERM).
proc_kill() {
  local pid="$1" signal="${2:-TERM}"
  kill "-$signal" -- "$pid" 2>/dev/null
}

# Command line of a running PID from /proc (Linux).
proc_command() {
  [[ -r "/proc/$1/cmdline" ]] || return 1
  tr '\0' ' ' < "/proc/$1/cmdline"
  echo
}

# Wait for a process to exit; 0 when it exited, 124 on timeout.
proc_wait() {
  local pid="$1" timeout_ms="${2:-5000}" waited=0
  while kill -0 "$pid" 2>/dev/null; do
    (( waited >= timeout_ms )) && return 124
    sleep 0.05
    waited=$(( waited + 50 ))
  done
  return 0
}

# Sleep for N milliseconds.
proc_sleep_ms() {
  local ms="${1:-0}"
  sleep "$(awk "BEGIN { printf \"%.3f\", $ms / 1000 }")"
}
