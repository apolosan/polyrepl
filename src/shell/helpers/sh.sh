#!/usr/bin/env bash
# SHREPL process/shell helpers (RF-SH-005) — subprocess wrappers with captured output.
sh_run() { bash -c "$*"; }
sh_capture() { "$@" 2>&1; }
sh_has() { command -v -- "$1" >/dev/null 2>&1; }
