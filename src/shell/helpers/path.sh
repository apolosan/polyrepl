#!/usr/bin/env bash
# SHREPL path helpers (RF-SH-005) — pure string/realpath utilities.
path_join() { local IFS=/; printf '%s' "$*"; }
path_dirname() { dirname -- "$1"; }
path_basename() { basename -- "$1"; }
path_abs() {
  local d b
  d="$(dirname -- "$1")"
  b="$(basename -- "$1")"
  (cd -- "$d" 2>/dev/null && printf '%s/%s' "$PWD" "$b")
}
