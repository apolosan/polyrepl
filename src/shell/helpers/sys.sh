#!/usr/bin/env bash
# SHREPL system/environment helpers (RF-SH-005).
sys_name() { uname -s; }
sys_hostname() { hostname 2>/dev/null || cat /etc/hostname 2>/dev/null; }
sys_user() { id -un; }
