# HELPERS_TO_MODIFY — helpers with non-pure-Lua dependencies

> Policy (user decision, 2026-08-26): helpers MUST be 100% Lua script whenever
> possible. When a helper cannot be pure Lua (missing stdlib capability, missing
> access, etc.), it is implemented with the smallest possible external dependency
> and REGISTERED HERE as a candidate for future pure-Lua replacement.

| Helper | Current non-Lua dependency | Why it is not pure Lua (v1) | Path to pure Lua |
|---|---|---|---|
| `mcp.tools` / `mcp.call` | `src/lua/mcp-bridge.mjs` (Node one-shot stdio JSON-RPC bridge, spawned via `io.popen`) | Standard Lua has no bidirectional subprocess pipes (`io.popen` is unidirectional), and MCP stdio requires a full-duplex JSON-RPC session (initialize → initialized → tools/call) | (a) pure-Lua full-duplex pipe via `posix`/`luaposix` if ever vendored; (b) pi host-call bridge (`HOST_CALL mcp_call`) once pi exposes an MCP client API to extensions — then the bridge becomes a yield, not a subprocess |
| `web.fetch` / `web.search` / `web.download` | external `curl` binary via `io.popen` | Standard Lua has no socket/HTTP API | Replace with pure-Lua HTTP over LuaSocket IF LuaSocket is ever vendored with the extension; keep `sh.has("curl")` degradation either way |
| `proc.list` / `proc.is_alive` / `proc.kill` / `proc.wait` | external `ps` / `kill` binaries via `io.popen` | Standard Lua has no process table; POSIX tools are the only reliable source | Same path as fs: a vendored `lfs`/`posix` module would allow /proc parsing in pure Lua (`/proc/<pid>/stat`, `/proc/<pid>/cmdline`) — medium priority |
| `fs.ls` / `fs.find` / `fs.mkdir_p` / `fs.is_file` / `fs.is_dir` | POSIX shell utilities (`ls`, `find`, `mkdir`, `test`) via `io.popen` | Standard Lua has no directory iteration or mkdir | No pure-stdlib path exists in Lua 5.x; would require a vendored `lfs` (LuaFileSystem). Lowest priority — `io.popen` is still Lua stdlib, only the spawned utility is external || `sh.run` / `sh.has` (transport) | any external binary via `io.popen` | `sh` IS the transport: it centralizes every process spawn used by web (curl), proc (ps/kill/nohup), fs (mkdir/test/ls/find/stat/rmdir), mcp (node bridge), vcs (jj), state (mkdir), time (sleep) | stays the single spawn point; pure-Lua full-duplex pipes/spawn need a vendored `luv` or `luaposix` (see docs/RESEARCH_PURE_LUA_HELPERS.md) |
| `state.dump` / `state.restore` | `mkdir -p` via `sh.run` | creating the snapshot directory before writing the Memento file | vendored `lfs` `mkdir` in pure Lua (same dependency as fs.*) |
| `time.sleep_ms` | `sleep` via `sh.run` | Lua stdlib has no sleep and busy-wait is unacceptable | vendored `luv` timer or `posix` nanosleep — medium priority |
| `vcs.*` | `jj` via `sh.run` | no process spawn in Lua stdlib | vendored `luv` spawn — after mcp transport, this is the next candidate |

Everything else in `src/lua/helpers.lua` is pure Lua stdlib (no spawned process). This registry is enforced by `tests/unit/helpers-purity.test.ts` (RF-50): any helper that spawns a process or delegates through `sh.run` MUST have a row below.
### Progress log (2026-08-26)

| Helper | Status | What changed |
|---|---|---|
| `web.search` | PARSER NOW PURE LUA (transport still curl) | DDG endpoints block this host (`anomaly` pages, probed live). Rewritten against Bing SERP via new `web._parse_bing`; `ck/a` `u=` payloads decoded with new pure-Lua `text.base64_decode`; numeric HTML entities unescaped to UTF-8. |
| `web.fetch` | improved | Now follows redirects (`curl -sSL`) — required for `ck/a` and general robustness. |
| `web.report` (new) | NEW HELPER | Search + deep-dive + structured markdown research document; jina reader (`r.jina.ai`) followed by direct fetch; pure-Lua parsing/assembly, curl only as transport. |
| `text.base64_encode` / `text.base64_decode` (new) | NEW, PURE LUA | Standard + URL-safe alphabet, lenient padding. Zero external deps. |
| `proc.*` | PENDING | Pure-Lua `/proc` reads blocked on directory iteration (needs vendored `lfs` — Lua 5.5-ready v1.9.0, verified 2026-08-26) — see docs/RESEARCH_PURE_LUA_HELPERS.md. |
| `fs.*` | PENDING | Vendored `lfs` v1.9.0 is Lua-5.5-ready (CI matrix, PRs #185/#189) — next target. |
| `mcp.*` | PENDING | Node bridge stays; `luaposix` blocked for 5.5 (issue #394 open); `luv` v1.52.1-0 is 5.5-ready (pipes/spawn/kill) — medium-term candidate. |
| `sh.*`, `state.dump`, `time.sleep_ms`, `vcs.*` (new, RF-50) | NOW REGISTERED | Static purity audit (`tests/unit/helpers-purity.test.ts`) proved these four spawn/process users had no registry row. Registered with paths to pure Lua. Enforcement is now test-locked: spawn or `sh.run` without a row fails the suite. |
| `web.fetch` / `web.search` (RF-51, RF-52) | IMPROVED | `web.fetch` now sends a default `User-Agent` (bare curl UA gets bot-blocked/403s) and non-2xx errors carry status + body snippet. `web.search` was rebuilt: direct Bing SERPs serve anomaly pages from this host even with mkt/setlang — now it fetches `r.jina.ai` over DuckDuckGo html (jina fetches server-side) and parses the markdown in pure Lua, with a relevance filter that drops junk blocks. Transport unchanged (curl). |
| `sh.*`, `state.dump`, `time.sleep_ms`, `vcs.*` (RF-50) | REGISTERED | Static purity audit (`tests/unit/helpers-purity.test.ts`) proved these four spawn/process users had no row in the registry. Enforcement is now test-locked: spawn or `sh.run` without a row fails the suite. |
| `sys.lockfile` / `sys.unlockfile` / `sys.disk_usage` (RF-64) | `mkdir`/`rmdir`/`df` via `sh.run` | advisory locks need atomic mkdir; disk stats need df | vendored `lfs` mkdir/stat + `/proc/mounts` parsing — medium priority |
