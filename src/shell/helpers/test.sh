#!/usr/bin/env bash
# SHREPL test helper (RF-3291) — runs a test command in the async test lane.
# Loaded at session start from src/shell/helpers/*.sh (glob order).

# Run a test command asynchronously via the test lane.
# Returns a JSON summary: { jobId, command, accepted, deduped, evicted }.
test_run() {
  local cmd="$1"
  local rev="${2:-}"
  # The bridge will intercept this and route to the test lane.
  # We emit a special marker that the turn-pipeline recognizes.
  printf 'POLYREPL_TEST_RUN:%s\n' "$(printf '%s' "$cmd" | jq -Rs .)"
  if [[ -n "$rev" ]]; then
    printf 'POLYREPL_TEST_REV:%s\n' "$(printf '%s' "$rev" | jq -Rs .)"
  fi
}