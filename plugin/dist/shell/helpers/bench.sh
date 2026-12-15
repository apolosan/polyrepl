#!/usr/bin/env bash
# SHREPL benchmark helpers (RF-SH-005 / SHREPL_PLAN passo 5) — bounded wall-clock
# measurement of shell commands. Mirrors the Lua `bench` pack (median of N runs).

# Current wall-clock time in milliseconds since the epoch.
bench_now_ms() {
  date +%s%3N
}

# Elapsed milliseconds between two bench_now_ms samples (end defaults to now).
bench_elapsed_ms() {
  local start="$1" end="${2:-$(date +%s%3N)}"
  echo $(( end - start ))
}

# Median wall-clock milliseconds of N runs of a command.
bench_run() {
  local reps="${1:-1}"; shift
  local -a samples=()
  local i start end
  for (( i = 0; i < reps; i++ )); do
    start="$(date +%s%3N)"
    bash -c "$*" >/dev/null 2>&1
    end="$(date +%s%3N)"
    samples+=( $(( end - start )) )
  done
  printf '%s\n' "${samples[@]}" | sort -n | awk -v n="${#samples[@]}" 'NR == int((n + 1) / 2) { print; exit }'
}
