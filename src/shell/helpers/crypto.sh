#!/usr/bin/env bash
# SHREPL crypto helpers (RF-SH-005) — digests, entropy and UUIDs via standard
# POSIX tools. Canonical cross-REPL names: crypto.sha256 / crypto.random_uuid
# (src/repl/helper-catalog.ts); the underscore names match the shell pack style.

# SHA-256 hex digest of the first argument (or of stdin when omitted).
crypto_sha256() {
  if [[ -n "${1:-}" ]]; then
    printf '%s' "$1" | sha256sum 2>/dev/null | awk '{print $1}'
  else
    sha256sum 2>/dev/null | awk '{print $1}'
  fi
}

# N random hex bytes from /dev/urandom (default 16).
crypto_random_bytes() {
  local n="${1:-16}"
  if [[ -r /dev/urandom ]]; then
    head -c "$n" /dev/urandom | od -An -tx1 | tr -d ' \n'
    echo
  else
    echo "crypto_random_bytes: /dev/urandom unavailable" >&2
    return 1
  fi
}

# RFC-4122 version 4 UUID from uuidgen or the kernel UUID source.
crypto_random_uuid() {
  if command -v uuidgen >/dev/null 2>&1; then
    uuidgen | tr 'A-F' 'a-f'
  elif [[ -r /proc/sys/kernel/random/uuid ]]; then
    head -n1 /proc/sys/kernel/random/uuid
  else
    echo "crypto_random_uuid: no UUID source available" >&2
    return 1
  fi
}

# Base64-encode the first argument (standard alphabet).
crypto_base64_encode() { printf '%s' "${1:-}" | base64; }
# Decode a standard-base64 first argument back to text.
crypto_base64_decode() { printf '%s' "${1:-}" | base64 -d; }
