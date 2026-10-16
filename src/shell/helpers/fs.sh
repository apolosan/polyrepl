#!/usr/bin/env bash
# SHREPL filesystem helpers (RF-SH-005) — token-cheap wrappers with early failures.
fs_read_file() {
  [[ -f "$1" ]] || { echo "fs_read_file: not a file: $1" >&2; return 1; }
  cat -- "$1"
}
fs_write_file() {
  local p="$1"; shift
  mkdir -p -- "$(dirname -- "$p")" || return 1
  printf '%s' "$*" > "$p"
}
fs_append_file() {
  local p="$1"; shift
  printf '%s' "$*" >> "$p"
}
fs_ls() { ls -la -- "$@"; }
fs_exists() { [[ -e "$1" ]]; }
fs_mkdir() { mkdir -p -- "$1"; }
