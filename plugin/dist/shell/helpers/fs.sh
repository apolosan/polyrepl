#!/usr/bin/env bash
# SHREPL filesystem helpers (RF-SH-005) — token-cheap wrappers with early failures.

# Read a file to stdout (fails early when the path is not a file).
fs_read_file() {
  [[ -f "$1" ]] || { echo "fs_read_file: not a file: $1" >&2; return 1; }
  cat -- "$1"
}
# Write the remaining arguments to a file, creating parent directories.
fs_write_file() {
  local p="$1"; shift
  mkdir -p -- "$(dirname -- "$p")" || return 1
  printf '%s' "$*" > "$p"
}
# Append the remaining arguments to a file.
fs_append_file() {
  local p="$1"; shift
  printf '%s' "$*" >> "$p"
}
# List the entry names of a directory, one per line (hidden included).
fs_ls() { ls -1A -- "${1:-.}"; }
# True when the path exists (file, dir or symlink).
fs_exists() { [[ -e "$1" ]]; }
# Create a directory recursively (mkdir -p).
fs_mkdir() { mkdir -p -- "$1"; }
# Find files under a root matching a glob pattern (sorted).
fs_find() {
  local root="${1:-.}" pattern="${2:-*}"
  [[ -d "$root" ]] || return 1
  find "$root" -name "$pattern" -type f 2>/dev/null | sort
}
# Print name, size and mtime for a path.
fs_stat() {
  [[ -e "$1" ]] || { echo "fs_stat: not found: $1" >&2; return 1; }
  stat -c '%n %s %Y' -- "$1"
}
# Count newlines in a file.
fs_count_lines() { wc -l < "$1"; }
# Copy a file.
fs_copy() { cp -- "$1" "$2"; }
# Move or rename a path.
fs_move() { mv -- "$1" "$2"; }
# Recursive remove guarded against unsafe targets (/ , $HOME, empty).
fs_rm() {
  local p="$1"
  [[ -z "$p" || "$p" == "/" || "$p" == "$HOME" || "$p" == "." ]] && { echo "fs_rm: refused unsafe target '$p'" >&2; return 1; }
  rm -rf -- "$p"
}
