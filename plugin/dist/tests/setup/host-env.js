"use strict";
// The Claude Code host sets POLYREPL_HOST=claude-code in its own process (src/claude/host.ts) and every child inherits it;
// tests choose their host explicitly, so a suite launched from inside the plugin must not inherit it.
delete process.env.POLYREPL_HOST;
