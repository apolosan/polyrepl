#!/usr/bin/env bash
# SHREPL time helpers (RF-SH-005).

# Epoch time in milliseconds.
time_now_ms() { date +%s%3N; }
# Epoch time in seconds.
time_epoch_s() { date +%s; }
# Current UTC timestamp in ISO-8601 format.
time_iso_now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
# Sleep for N milliseconds.
time_sleep_ms() { sleep "$(awk "BEGIN { printf \"%.3f\", ${1:-0} / 1000 }")"; }
