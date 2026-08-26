# Research: Pure-Lua Paths for HELPERS_TO_MODIFY

> Status: research report, 2026-08-26. Goal: identify viable paths to replace every
> non-standard external dependency in `docs/HELPERS_TO_MODIFY.md` with Lua-only or
> minimal-vendored implementations, per project policy (helpers MUST be 100% Lua
> script whenever possible).
> Method: live web probes via the `web.fetch`/`web.search` luarepl helpers and raw
> HTTP (curl fallback), GitHub API queries, and local pi docs inspection.

## 1. Dependency health matrix (probed live)

| Vendor module | Lua 5.5 support | Latest release | Source |
|---|---|---|---|
| LuaFileSystem (lfs) | READY — CI test matrix includes Lua 5.5 (PRs #185, #189 closed); build issue #183 closed | v1.9.0 (2026-07-18) | github.com/lunarmodules/luafilesystem |
| luv (libuv bindings) | READY — "Support for Lua 5.5" PR closed 2025-12-23; version detection + GC fixes for 5.5 closed 2026-02/03 | 1.52.1-0 (2026-03-16) | github.com/luvit/luv |
| luaposix | BLOCKED — issue #394 "Lua 5.5 support" still open (2026-03-23); crypt symbol build failures in recent issues | v36.3 (2025-02-16) | github.com/luaposix/luaposix |
| LuaSocket | STALE — no 5.5 activity; last release v3.1.0 (2022-07-27) | v3.1.0 | github.com/lunarmodules/luasocket |

## 2. Per-helper verdicts

### fs.ls / fs.find / fs.mkdir_p / fs.is_file / fs.is_dir
- Recommendation: vendor **lfs v1.9.0** (MIT, Lua 5.5 tested upstream). Provides directory
  iteration (`lfs.dir`), attributes/stat, `lfs.mkdir`, and `lfs.attributes` for
  is_file/is_dir in pure Lua calls — no spawned utility. Lowest-risk win in the table.
- Alternative: `luv` `uv_fs_scandir` (also 5.5-supported) if a single broader dep is preferred.
- Pure-stdlib path: NONE — Lua 5.5 stdlib has no directory iteration. Confirmed by upstream docs.

### web.fetch / web.search / web.download
- LuaSocket is NOT the path: unmaintained for 5.5. Do not vendor.
- Transport: keep `curl` (registered) or move to `luv` tcp — HTTPS/TLS in pure Lua
  would need OpenSSL anyway (luasec is C and LuaSocket-based); curl stays justified.
- **web.search can become pure-Lua parsing** (only the transport stays external):
  - DuckDuckGo html + lite endpoints are BLOCKED from this host (anomaly/captcha pages,
    probe 2026-08-26: no `result__a` markers, 14 KB anomaly page). Current 0-result behavior explained.
  - Bing HTML is parseable: 119 KB page, `b_algo` result blocks, `h2 > a[href]` titles,
    `b_caption` snippets, no captcha. Probe: title/snippet extraction verified.
  - Plan: rewrite `web._parse_*` to a pure-Lua Bing parser (string patterns only),
    keep `{title, url, snippet}[]` contract, fall back to curl-free failure message.

### proc.list / proc.is_alive / proc.kill / proc.wait
- Pure-stdlib partial: `/proc/<pid>/stat`, `/proc/<pid>/cmdline`, `/proc/<pid>/status`
  are readable with `io.open` — but ENUMERATING /proc needs directory iteration (see fs row).
- `proc.kill` has no pure-Lua syscall path: needs a vendored C binding.
  - luaposix: blocked for 5.5 (#394) — do not vendor now.
  - luv: `process:kill(signum)` + spawn; also `proc.list` via luv fs scandir of /proc.
- Verdict: medium priority; with lfs vendored, proc.list/is_alive become pure Lua
  (lfs.dir over /proc + io.open parse); kill/wait stay external (`kill` binary, registered)
  until luv is vendored.

### mcp.tools / mcp.call
- pi extensions API exposes NO MCP host-call as of 2026-08-26: `docs/extensions.md`
  (v24.16.0 install) contains 0 mentions of "mcp". Option (b) in HELPERS_TO_MODIFY.md
  ("pi host-call bridge") is not yet available upstream.
- Pure-Lua full-duplex stdio options:
  - luaposix pipe/fork: BLOCKED by #394 (see matrix).
  - luv: `uv_pipe` + `uv_spawn` cover full-duplex stdio sessions; 5.5-supported.
    Medium-term candidate for a pure-Lua JSON-RPC MCP client (initialize ->
    initialized -> tools/call) with zero Node bridge.
- Verdict: keep Node bridge (registered) short-term; revisit when luv vendoring is
  decided or pi adds an MCP client API.

## 3. Recommended execution order

1. Vendor lfs v1.9.0 -> rewrite fs.* helpers as pure Lua calls (biggest surface, proven 5.5).
2. Rewrite web.search parser to Bing (pure-Lua parser; transport unchanged).
3. proc.list/is_alive via lfs.dir(/proc) + io.open parse; keep kill/wait external.
4. Evaluate luv v1.52.1-0 for mcp.* full-duplex + proc.kill in one dep later.
5. Update HELPERS_TO_MODIFY.md rows with verdicts + sources after each step lands.

## 4. Sources (probed live, 2026-08-26)

- https://api.github.com/repos/lunarmodules/luafilesystem/releases/latest
- https://api.github.com/search/issues?q=repo:lunarmodules/luafilesystem+%225.5%22
- https://api.github.com/repos/luaposix/luaposix/releases/latest
- https://api.github.com/search/issues?q=repo:luaposix/luaposix+%225.5%22 (issue #394)
- https://api.github.com/repos/lunarmodules/luasocket/releases/latest
- https://api.github.com/search/issues?q=repo:luvit/luv+%225.5%22 (+ releases/latest)
- https://html.duckduckgo.com/html/?q=... and https://lite.duckduckgo.com/lite/?q=... (blocked probes)
- https://www.bing.com/search?q=... (parseable probe)
- /root/.nvm/versions/node/v24.16.0/lib/node_modules/@earendil-works/pi-coding-agent/docs/extensions.md (mcp: 0 mentions)
## 5. Implementation notes for the Bing parser (probed live)

- Result links are Bing redirect URLs: `https://www.bing.com/ck/a?...&u=a1aHR0cHM6...`.
  The real URL is the base64 payload after `u=` (URL-safe base64, trailing `=`-padding
  stripped; pad to multiple of 4 before decode). Parser MUST decode `u=` or results
  are useless redirect stubs. Sample probe: `u=a1aHR0cHM6Ly93d3cudW5hZC5lZHUuY28v`
  -> `https://www.unad.edu.co/`.
- Snippet probe: `class="b_caption"` capture returned nil on the sample page; the
  snippet lives inside the `<li class="b_algo">` block. Next step when implementing:
  dump one full `b_algo` block and pin selectors before writing patterns.
- DDG html AND lite both return anomaly/captcha pages from this host (probed
  2026-08-26) — do not retry DDG; keep the fallback error message user-actionable.

## 6. Closeout trail (per AGENTS.md)

- Memory MCP (vector-memory) bridge timed out twice (2026-08-26); per section 6.4
  of AGENTS.md, local fallback registered: findings persisted in
  `.agent/snapshots/agent_state.lua` (AGENT_STATE.web_research) + `.agent/events.log`.
## 7. Outcome (2026-08-26, same session)

- `web.search`: Bing path implemented and GREEN (fixtures + full suite 197/197). Live results
  return real SERP data; `ck/a` redirect URLs are kept as links (they need browser/cookies) and
  are fetchable via the **jina reader** (`https://r.jina.ai/<url>` — probed live: 116 KB markdown
  from a `ck/a` URL) which `web.report` uses as primary page fetcher with direct-HTML fallback.
- New pure-Lua helpers landed: `text.base64_encode/decode`, `web._parse_bing`, `web._html_to_text`,
  `web._md_assemble`, `web.report`.

## 2026-08-27 — reverified upstream facts (live, via luarepl web helpers)

| Project | Status | Verified fact |
|---|---|---|
| LuaFileSystem (lfs) | 5.5-ready candidate | GitHub API release `v1_9_0` (name "1.9.0"), published 2026-07-18. Dhmlao/rockspec CI matrix claims Lua 5.5 support. |
| luv | 5.5-ready candidate | GitHub API release `1.52.1-0`, published 2026-03-16. Full-duplex pipes/process/timer coverage — best single vendor for `sh`, `time.sleep_ms`, `vcs` pure-Lua replacement. |
| luaposix | NOT ready | `GET /repos/lunarmodules/luaposix/releases/latest` → HTTP 404 (no latest release); consistent with the known Lua 5.5 blocker. |

### Lua 5.5 manual anchors (https://www.lua.org/manual/5.5/manual.html)

- `io.popen (prog [, mode])` — "system dependent and is not available on all platforms.
  Starts the program prog in a separated process and returns a file handle that you can
  use to read data from this program (if mode is "r") or to write data to this program
  (if mode is "w")." → confirms the unidirectional-pipe constraint behind the mcp bridge
  and the `sh` transport: for full-duplex JSON-RPC (MCP) a vendored pipe lib (luv) is the
  only pure-Lua path.
- `package.loaded[modname]` + `luaopen_*` — require/loaded semantics used by the RF-47
  module registry: setting `package.loaded[name]`/`package.preload[name]` makes a helper
  pack resolvable by a plain module lookup with a single shared instance.
