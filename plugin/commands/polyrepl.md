---
description: "polyrepl meta-command — same subdomains as pi's /polyrepl: <lang> on|off (lua python js julia lisp shell), builtin|extension|tools on|off, on|off, learning, reflection, async, strict-follow, goal, locale, clm, libraries, binaries"
argument-hint: "[lua|python|js|julia|lisp|shell on|off] | builtin on|off | on|off | learning on|off | locale <id> | goal set|clear|status ..."
allowed-tools: Bash(node:*)
---
!`node "${CLAUDE_PLUGIN_ROOT}/dist/claude/cli.js" cmd $ARGUMENTS`

The block above is the output of the user's `/polyrepl` command. Relay it to the user as-is and take no other action.
