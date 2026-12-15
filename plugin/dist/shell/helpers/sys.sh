#!/usr/bin/env bash
# SHREPL system/environment helpers (RF-SH-005).

# OS name (uname -s).
sys_name() { uname -s; }
# Host name.
sys_hostname() { hostname 2>/dev/null || cat /etc/hostname 2>/dev/null; }
# Current user name.
sys_user() { id -un; }
# PID of this shell session.
sys_pid() { echo $$; }
# Current working directory.
sys_cwd() { pwd; }
# Lowercase OS platform identifier.
sys_platform() { uname -s | tr '[:upper:]' '[:lower:]'; }
# Value of an environment variable by name.
sys_env() { printf '%s' "${!1:-}"; }
