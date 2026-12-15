#!/usr/bin/env bash
# SHREPL process/shell helpers (RF-SH-005) — subprocess wrappers with captured output.

# Run a command through `bash -c` (arguments are joined by the caller).
sh_run() { bash -c "$*"; }
# Run a command and capture stdout+stderr.
sh_capture() { "$@" 2>&1; }
# True when the executable is on PATH (capability detection).
sh_has() { command -v -- "$1" >/dev/null 2>&1; }
