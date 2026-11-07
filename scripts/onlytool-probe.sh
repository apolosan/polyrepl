#!/bin/sh
# onlytool-probe.sh — reproducible live probe for polyrepl's onlyTool dispatch.
#
# PROVES: in TOOL-CALL MODE (onlyTool) the nested call `@tool <name> {args}`
#         reaches a host tool exposed to the session (here: the `read`
#         built-in) and returns that tool's output.
# VERDICT: DISPATCH-OK  = the tool output came back (marker found);
#          DISPATCH-FAIL = it did not (dispatch refused, tool inactive, host
#                          without a nested executor, wrong argument key, ...).
#
# The probe NEVER runs the test suite and NEVER touches git/jj. It writes only
# inside its own mktemp root; everything else is printed to stdout.
#
# Usage: scripts/onlytool-probe.sh [--ext PATH] [--arg-key NAME] [--marker STR]
#         [--timeout SEC] [--prompt TEXT] [--state-json JSON] [--keep] [--dry-run]

set -u

EXT_DEFAULT="/home/einar/Documentos/polyrepl/dist/index.js"
EXT="${PROBE_EXT:-$EXT_DEFAULT}"
# pi >= 1.5 names the read argument `path` (dist/core/tools/read.js:
# `path: Type.String(...)`). `file_path` is kept as an explicit option because
# it is the form the original task statement used.
ARG_KEY="${PROBE_ARG_KEY:-path}"
MARKER="${PROBE_MARKER:-probe-ok}"
TIMEOUT_SECS="${PROBE_TIMEOUT:-180}"
STATE_JSON="${PROBE_STATE_JSON:-{\"__polyrepl_only_tool__\": true}}"
PROMPT_OVERRIDE="${PROBE_PROMPT:-}"
PI_FLAGS="${PROBE_PI_FLAGS:-}"
KEEP=0
DRY_RUN=0

fail() {
  printf 'onlytool-probe: %s\n' "$*" >&2
  exit 2
}

usage() {
  cat <<'EOF'
Usage: scripts/onlytool-probe.sh [options]

  --ext PATH        built extension to probe (default: PROBE_EXT or
                    /home/einar/Documentos/polyrepl/dist/index.js)
  --arg-key NAME    argument name for the nested read call (default: PROBE_ARG_KEY
                    or "path" — the pi >= 1.5 read schema; use "file_path" for the
                    original task-statement form)
  --marker STR      expected marker in the output (default: PROBE_MARKER or probe-ok)
  --timeout SEC     wall-clock limit for the pi run (default: PROBE_TIMEOUT or 180)
  --prompt TEXT     override the prompt ("{root}" and "{argkey}" are substituted)
  --state-json JSON  .agent/polyrepl-state.json content (default:
                    PROBE_STATE_JSON or {"__polyrepl_only_tool__": true})
  --keep            keep the temp root and print its path
  --dry-run         print the resolved argv/state/prompt and exit 0 (never runs pi)

Environment overrides: PROBE_EXT PROBE_ARG_KEY PROBE_MARKER PROBE_TIMEOUT
PROBE_STATE_JSON PROBE_PROMPT PROBE_PI_FLAGS
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --ext)       [ $# -ge 2 ] || fail "--ext needs a path";     EXT="$2"; shift 2 ;;
    --arg-key)   [ $# -ge 2 ] || fail "--arg-key needs a name";  ARG_KEY="$2"; shift 2 ;;
    --marker)    [ $# -ge 2 ] || fail "--marker needs a value";  MARKER="$2"; shift 2 ;;
    --timeout)   [ $# -ge 2 ] || fail "--timeout needs seconds"; TIMEOUT_SECS="$2"; shift 2 ;;
    --prompt)    [ $# -ge 2 ] || fail "--prompt needs a text";   PROMPT_OVERRIDE="$2"; shift 2 ;;
    --state-json) [ $# -ge 2 ] || fail "--state-json needs JSON"; STATE_JSON="$2"; shift 2 ;;
    --keep)      KEEP=1; shift ;;
    --dry-run)   DRY_RUN=1; shift ;;
    -h|--help)   usage; exit 0 ;;
    *)           printf 'onlytool-probe: unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

case "$TIMEOUT_SECS" in
  ''|*[!0-9]*) fail "--timeout must be a positive integer: $TIMEOUT_SECS" ;;
esac
[ "$TIMEOUT_SECS" -gt 0 ] || fail "--timeout must be a positive integer: $TIMEOUT_SECS"
[ -f "$EXT" ] || fail "extension not found: $EXT (build it first with: bun run build)"
command -v timeout >/dev/null 2>&1 || fail "coreutils 'timeout' not found on PATH"
command -v pi >/dev/null 2>&1 || fail "host 'pi' not found on PATH"

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

mtime_of() {
  stat -c '%y' "$1" 2>/dev/null || stat -f '%Sm' "$1" 2>/dev/null || printf 'unknown\n'
}

TMP_BASE="${TMPDIR:-/tmp}"
root="$(mktemp -d "${TMP_BASE%/}/onlytool-probe.XXXXXX")" || fail "mktemp -d failed"

cleanup() {
  if [ "$KEEP" -eq 1 ]; then
    printf 'kept-temp-root: %s\n' "$root"
    return 0
  fi
  case "$root" in
    "${TMP_BASE%/}"/onlytool-probe.*) rm -rf -- "$root" ;;
    *) printf 'kept-temp-root (unexpected path, not removed): %s\n' "$root" ;;
  esac
}

mkdir -p "$root/.agent" || fail "cannot create $root/.agent"
printf '%s' "$STATE_JSON" > "$root/.agent/polyrepl-state.json" || fail "cannot write the state file"
printf '%s' 'probe-ok' > "$root/probe.txt" || fail "cannot write the probe file"

if [ -n "$PROMPT_OVERRIDE" ]; then
  PROMPT_TEMPLATE="$PROMPT_OVERRIDE"
else
  PROMPT_TEMPLATE="$(cat <<'EOF'
Make exactly ONE tool call to the `polyrepl` tool. Its `code` argument must be exactly this single line:
@tool read {"{argkey}":"{root}/probe.txt"}
Then print the tool's output text verbatim (the exact characters the tool returned) and nothing else.
Do not call any other tool, and do not read the file with any other tool.
EOF
)"
fi
PROMPT="$(printf '%s' "$PROMPT_TEMPLATE" | sed -e "s|{root}|$root|g" -e "s|{argkey}|$ARG_KEY|g")"

PI_PATH="$(command -v pi)"
PI_VERSION="$(pi --version 2>&1 | head -1)"
EXT_SHA256="$(sha256_of "$EXT")"
EXT_MTIME="$(mtime_of "$EXT")"

printf '=== onlytool-probe ===\n'
printf 'root: %s\n' "$root"
printf 'ext: %s\n' "$EXT"
printf 'ext-sha256: %s\n' "$EXT_SHA256"
printf 'ext-mtime: %s\n' "$EXT_MTIME"
printf 'pi: %s (%s)\n' "$PI_PATH" "$PI_VERSION"
printf 'pi-flags: %s\n' "${PI_FLAGS:-<none>}"
printf 'argv: cd %s && %s --print%s -e %s %s\n' \
  "$root" "$PI_PATH" "${PI_FLAGS:+ $PI_FLAGS}" "$EXT" "$PROMPT"
printf 'timeout-secs: %s\n' "$TIMEOUT_SECS"
printf 'arg-key: %s\n' "$ARG_KEY"
printf 'marker: %s\n' "$MARKER"
printf 'state-file: %s\n' "$(cat "$root/.agent/polyrepl-state.json")"
printf 'probe-file: %s\n' "$(cat "$root/probe.txt")"
printf 'prompt: %s\n' "$PROMPT"

if [ "$DRY_RUN" -eq 1 ]; then
  printf 'dry-run: pi was NOT invoked\n'
  cleanup
  exit 0
fi

status=0
(
  cd "$root" || exit 1
  # shellcheck disable=SC2086 # PI_FLAGS is intentionally word-split into flags
  timeout "$TIMEOUT_SECS" pi --print $PI_FLAGS -e "$EXT" "$PROMPT" > "$root/probe.out" 2>&1
) || status=$?

printf -- '--- probe output (last 120 lines of %s/probe.out) ---\n' "$root"
if [ -s "$root/probe.out" ]; then
  tail -n 120 "$root/probe.out"
else
  printf '(probe.out is empty)\n'
fi
printf -- '--- end probe output ---\n'
printf 'exit-status: %s\n' "$status"

if [ "$status" -eq 124 ]; then
  printf 'TIMEOUT after %ss\n' "$TIMEOUT_SECS"
fi

if grep -Fq -- '[END]' "$root/probe.out" 2>/dev/null; then
  envelope_end="seen"
else
  envelope_end="absent"
fi
if grep -Fq -- "$MARKER" "$root/probe.out" 2>/dev/null; then
  marker_found="yes"
  verdict="DISPATCH-OK"
else
  marker_found="no"
  verdict="DISPATCH-FAIL"
fi
printf 'envelope-end: %s\n' "$envelope_end"
printf 'marker-found: %s\n' "$marker_found"
printf 'verdict: %s\n' "$verdict"

cleanup
[ "$status" -eq 124 ] && exit 124
exit 0
