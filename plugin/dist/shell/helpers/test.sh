#!/usr/bin/env bash
# SHREPL test helper (RF-3291) — tests ALWAYS run in the async test lane: the host drains
# the request after the turn and lists the job in [QUEUE]; read it with jobs_output.

# test_run <command> [revision]
test_run() {
  [[ -n "${1:-}" ]] || { echo "test_run: command must be non-empty" >&2; return 1; }
  local cmd rev="null"
  cmd="$(_jobs_json_str "$1")" || return 1
  if [[ -n "${2:-}" ]]; then rev="$(_jobs_json_str "$2")" || return 1; fi
  _jobs_request "{\"op\":\"test\",\"command\":$cmd,\"revision\":$rev}" && echo "test_run: queued"
}
