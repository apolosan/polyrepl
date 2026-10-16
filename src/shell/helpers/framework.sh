#!/usr/bin/env bash
# polyrepl SHELL helpers framework (RF-SH-005) — loaded by ShellBackend.preamble.
# Mirrors src/lua/helpers/* in spirit; tiny, safe, idempotent.
POLYREPL_HELPERS_VERSION=1
POLYREPL_FRAMEWORK_LOADED=1
# Runtime discovery surface (RF-SH-006): `helpers.catalog`, `helpers.list`,
# `helpers.search <kw>` and `helpers.help <name>` inspect the loaded packs.
POLYREPL_HELPER_DISCOVERY_VERSION=1

# RLM sub-LLM request shim (intercepted by the session bridge when RLM is active).
llm_query() { echo "POLYREPL_LLM_QUERY:$1"; }
# RLM recursive query with context (intercepted by the session bridge when RLM is active).
rlm_query() { echo "POLYREPL_RLM_QUERY:$1"; }
# Print a [shell-helper] log line to stderr-merged output.
polyrepl_log() { echo "[shell-helper] $*"; }
# rm -rf guarded against unsafe targets (/ , $HOME and empty strings).
polyrepl_safe_rm() {
  local p="$1"
  [[ -z "$p" || "$p" == "/" || "$p" == "$HOME" || "$p" == "." ]] && { echo "POLYREPL: refused unsafe rm target '$p'" >&2 ; return 1; }
  rm -rf -- "$p"
}
# Round-trip shopt options (audit P-08) — preserves globstar/dotglob/etc. across turns.
polyrepl_shopt_dump() { shopt -p 2>/dev/null | sed 's/^shopt -u /shopt -s /' || true; }
# Re-apply the options captured by polyrepl_shopt_dump.
polyrepl_shopt_apply() { eval "$1" 2>/dev/null || true; }

# ---------------------------------------------------------------------------
# Runtime discovery (RF-SH-006). The bridge exports POLYREPL_HELPERS_DIR
# (colon-separated); when it is absent the directory of this file is used.
# Every *_() function defined in the pack files becomes discoverable, with the
# comment line directly above it as its summary.
# ---------------------------------------------------------------------------

# Directories that hold the loaded *.sh packs (one per line).
__polyrepl_helper_dirs() {
  local list="${POLYREPL_HELPERS_DIR:-}"
  if [[ -n "$list" ]]; then
    local IFS=':'
    local d
    for d in $list; do [[ -n "$d" ]] && printf '%s\n' "$d"; done
    return 0
  fi
  local self="${BASH_SOURCE[0]:-}"
  if [[ -n "$self" ]]; then
    (cd -- "$(dirname -- "$self")" 2>/dev/null && pwd)
    return $?
  fi
  return 1
}

# Emit `name<TAB>pack<TAB>summary<TAB>file` for every discoverable function.
__polyrepl_helper_entries() {
  local dir file pack
  while IFS= read -r dir; do
    [[ -d "$dir" ]] || continue
    for file in "$dir"/*.sh; do
      [[ -r "$file" ]] || continue
      pack="$(basename -- "$file" .sh)"
      awk -v pack="$pack" -v file="$(basename -- "$file")" '
        /^[[:space:]]*#/ {
          c = $0
          sub(/^[[:space:]]*#[[:space:]]*/, "", c)
          next
        }
        /^[a-zA-Z_][a-zA-Z0-9_]*[[:space:]]*\(\)[[:space:]]*\{/ {
          name = $0
          sub(/[^a-zA-Z0-9_].*$/, "", name)
          if (name == "" || name ~ /^__/) { c = ""; next }
          if (c == "") c = "helper defined in " file
          printf "%s\t%s\t%s\t%s\n", name, pack, c, file
          c = ""
          next
        }
        { c = "" }
      ' "$file"
    done
  done < <(__polyrepl_helper_dirs)
}

# helpers.list [pack] — callable names (one per line), optionally one pack.
helpers.list() {
  local pack="${1:-}" name p summary file
  while IFS=$'\t' read -r name p summary file; do
    [[ -z "$pack" || "$p" == "$pack" ]] && printf '%s\n' "$name"
  done < <(__polyrepl_helper_entries | sort -t "$(printf '\t')" -k2,2 -k1,1 -u)
}

# helpers.search <keyword> — name/summary/pack substring match (case-insensitive).
helpers.search() {
  local kw="${1:-}"
  if [[ -z "$kw" ]]; then
    echo "usage: helpers.search <keyword>" >&2
    return 2
  fi
  local needle="${kw,,}" name p summary file
  while IFS=$'\t' read -r name p summary file; do
    if [[ "${name,,}" == *"$needle"* || "${summary,,}" == *"$needle"* || "${p,,}" == *"$needle"* ]]; then
      printf '%s.%s - %s\n' "$p" "$name" "$summary"
    fi
  done < <(__polyrepl_helper_entries | sort -t "$(printf '\t')" -k2,2 -k1,1 -u)
}

# helpers.help <name> — pack/file/summary for one callable helper.
helpers.help() {
  local target="${1:-}"
  if [[ -z "$target" ]]; then
    echo "usage: helpers.help <name>   (names come from helpers.list)" >&2
    return 2
  fi
  local name p summary file
  while IFS=$'\t' read -r name p summary file; do
    if [[ "$name" == "$target" ]]; then
      printf '[%s] pack=%s file=%s\n%s\ncall with: %s ...\n' "$name" "$p" "$file" "$summary" "$name"
      return 0
    fi
  done < <(__polyrepl_helper_entries)
  echo "unknown helper '$target' — run helpers.catalog or helpers.search <keyword>" >&2
  return 1
}

# helpers.catalog — grouped packs with one-line summaries (mirrors [HELPERS]).
helpers.catalog() {
  local name p summary file last=""
  while IFS=$'\t' read -r name p summary file; do
    if [[ "$p" != "$last" ]]; then
      printf '[%s]\n' "$p"
      last="$p"
    fi
    printf '  %s - %s\n' "$name" "$summary"
  done < <(__polyrepl_helper_entries | sort -t "$(printf '\t')" -k2,2 -k1,1 -u)
}
