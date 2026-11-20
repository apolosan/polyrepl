#!/usr/bin/env bash
# SHREPL jobs helpers (RF-3291, PLAN_ASYNC_MODE §5) — same protocol as helpers/jobs.js:
# reads hit the ledger directly (host writes meta.json via temp file + rename);
# kill/test are request files the host drains after the turn; ack is a sentinel file.

_jobs_dir() { printf '%s' "${POLYREPL_JOBS_DIR:-$PWD/.agent/jobs}"; }

_jobs_id() {
  case "$1" in
    J[0-9]*) case "${1#J}" in *[!0-9]*) ;; *) return 0 ;; esac ;;
  esac
  echo "jobs: invalid job id '$1'" >&2
  return 1
}

_jobs_meta() {
  _jobs_id "$1" || return 1
  local meta; meta="$(_jobs_dir)/$1/meta.json"
  [[ -f "$meta" ]] || { echo "jobs: unknown job $1" >&2; return 1; }
  printf '%s' "$meta"
}

_jobs_status() { sed -n 's/^ *"status": *"\([a-z]*\)".*/\1/p' "$1" | head -n 1; }

# JSON string literal of $1; refuses control characters instead of mis-escaping them.
_jobs_json_str() {
  if [[ "$1" == *[[:cntrl:]]* ]]; then echo "jobs: control characters are not allowed" >&2; return 1; fi
  local s="${1//\\/\\\\}"
  printf '"%s"' "${s//\"/\\\"}"
}

_jobs_request() {
  local dir; dir="$(_jobs_dir)/requests"
  mkdir -p "$dir" || return 1
  local name; name="$(date +%s%N)-$$-$RANDOM.json"
  printf '%s\n' "$1" > "$dir/.$name.tmp" && mv "$dir/.$name.tmp" "$dir/$name"
}

# Print every job record (meta.json), oldest first.
jobs_list() {
  local dir; dir="$(_jobs_dir)"
  [[ -d "$dir" ]] || return 0
  local id
  for id in $(ls "$dir" | grep -E '^J[0-9]+$' | sort -t J -k 2 -n); do
    [[ -f "$dir/$id/meta.json" ]] && cat "$dir/$id/meta.json"
  done
}

# Print the record, then the job's out.log so far.
jobs_output() {
  local meta; meta="$(_jobs_meta "$1")" || return 1
  cat "$meta"
  [[ -f "$(_jobs_dir)/$1/out.log" ]] && cat "$(_jobs_dir)/$1/out.log"
  return 0
}

# Block until the job is no longer running (default 60 s; returns 1 on timeout).
jobs_wait() {
  local meta; meta="$(_jobs_meta "$1")" || return 1
  local deadline=$(( $(date +%s) + ${2:-60} ))
  while [[ "$(_jobs_status "$meta")" == "running" ]]; do
    (( $(date +%s) >= deadline )) && { echo "jobs_wait: $1 still running" >&2; return 1; }
    sleep 0.1
  done
  cat "$meta"
}

# Mark a finished job as consumed so [QUEUE] stops listing it (idempotent).
jobs_ack() {
  local meta; meta="$(_jobs_meta "$1")" || return 1
  [[ "$(_jobs_status "$meta")" == "running" ]] && { echo "jobs_ack: $1 is still running" >&2; return 1; }
  : > "$(_jobs_dir)/$1/acked"
}

# Ask the host to kill a running job (applied when this turn ends).
jobs_kill() {
  _jobs_meta "$1" >/dev/null || return 1
  _jobs_request "{\"op\":\"kill\",\"id\":\"$1\"}"
}
