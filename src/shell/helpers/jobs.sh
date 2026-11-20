#!/usr/bin/env bash
# SHREPL jobs helpers (RF-3291) — jobs.* over the ledger.
# Loaded at session start from src/shell/helpers/*.sh (glob order).

# Read a job's meta.json and print it as JSON.
jobs_read() {
  local id="$1"
  local meta=".agent/jobs/$id/meta.json"
  [[ -f "$meta" ]] && cat "$meta" || { echo '{"error":"not found"}' >&2; return 1; }
}

# List running jobs (one JSON per line).
jobs_list() {
  local dir=".agent/jobs"
  [[ -d "$dir" ]] || return 0
  for meta in "$dir"/*/meta.json; do
    [[ -f "$meta" ]] || continue
    cat "$meta"
  done
}

# Acknowledge a completed job (sets acked=true).
jobs_ack() {
  local id="$1"
  local meta=".agent/jobs/$id/meta.json"
  [[ -f "$meta" ]] || { echo "not found" >&2; return 1; }
  local tmp; tmp=$(mktemp)
  jq '.acked = true | .seq += 1' "$meta" > "$tmp" && mv "$tmp" "$meta"
  cat "$meta"
}

# Return the record + out.log content.
jobs_output() {
  local id="$1"
  local meta=".agent/jobs/$id/meta.json"
  local log=".agent/jobs/$id/out.log"
  [[ -f "$meta" ]] || { echo '{"error":"not found"}' >&2; return 1; }
  local record; record=$(cat "$meta")
  local out=""; [[ -f "$log" ]] && out=$(cat "$log")
  jq -n --argjson rec "$record" --arg out "$out" '{record: $rec, output: $out}'
}

# Wait until the job reaches a terminal state (poll meta.json).
jobs_wait() {
  local id="$1"
  local meta=".agent/jobs/$id/meta.json"
  [[ -f "$meta" ]] || { echo "not found" >&2; return 1; }
  while true; do
    local status; status=$(jq -r '.status // "unknown"' "$meta" 2>/dev/null || echo "unknown")
    [[ "$status" != "running" ]] && { cat "$meta"; return 0; }
    sleep 0.2
  done
}

# Kill a job with an optional reason.
jobs_kill() {
  local id="$1"
  local reason="${2:-shutdown}"
  local meta=".agent/jobs/$id/meta.json"
  [[ -f "$meta" ]] || { echo "not found" >&2; return 1; }
  local tmp; tmp=$(mktemp)
  jq --arg r "$reason" '.status = "killed" | .reason = $r | .seq += 1 | .finishedAt = now | .mergeState = "discarded"' "$meta" > "$tmp" && mv "$tmp" "$meta"
  cat "$meta"
}