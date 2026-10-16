#!/usr/bin/env bash
# SHREPL path helpers (RF-SH-005) — pure string/realpath utilities.

# Join path parts with '/'.
path_join() { local IFS=/; printf '%s' "$*"; }
# Directory part of a path.
path_dirname() { dirname -- "$1"; }
# Last path component.
path_basename() { basename -- "$1"; }
# Absolute path of a (possibly relative) path, resolving '.'/'..' via cd.
path_abs() {
  local d b
  d="$(dirname -- "$1")"
  b="$(basename -- "$1")"
  (cd -- "$d" 2>/dev/null && printf '%s/%s' "$PWD" "$b")
}
