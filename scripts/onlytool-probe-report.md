# onlyTool live probe — observed report (CURRENT + FIXED builds)

Single live probe run, 2026-11-03 (local) on the CURRENT build. Data below is the **verbatim**
output of the run — no hand-written claims about what the model "should" have answered.

## Run identity

| Field | Value |
|---|---|
| Worktree | `/home/einar/Documentos/wt/polyrepl/ot-probe` |
| Extension probed | `/home/einar/Documentos/polyrepl/dist/index.js` (CURRENT build) |
| Extension sha256 | `af67dbf469f66a4ac2a1254ee93a211f0097e9a6f826da5f3770aad86a74339f` |
| Extension mtime | `2026-11-03 03:48:11.639932696 -0300` |
| Host pi | `/root/.pi/agent/bin/pi` (1.5.0) |
| Temp root | `/tmp/onlytool-probe.GNa5x0` (kept: `--keep`) |
| Build freshness | 0 files in `src/` newer than `dist/index.js` → the probed dist matches `src` |

## Exact command line

```sh
cd /home/einar/Documentos/wt/polyrepl/ot-probe && ./scripts/onlytool-probe.sh --keep --timeout 420
```

Resolved argv printed by the probe:

```
argv: cd /tmp/onlytool-probe.GNa5x0 && /root/.pi/agent/bin/pi --print -e /home/einar/Documentos/polyrepl/dist/index.js Make exactly ONE tool call to the `polyrepl` tool. Its `code` argument must be exactly this single line:
@tool read {"file_path":"/tmp/onlytool-probe.GNa5x0/probe.txt"}
Then print the tool's output text verbatim (the exact characters the tool returned) and nothing else.
Do not call any other tool, and do not read the file with any other tool.
```

`--timeout 420` (default 180) because one probe run is two model turns and the single live-run
budget could not be spent on a timeout that hides the result.

## Exit status and verdict

```
exit-status: 124
TIMEOUT after 420s
envelope-end: seen
marker-found: no
verdict: DISPATCH-FAIL
```

`pi --print` did **not** exit on its own: the tool turn completed at `2026-11-03T14:38:17Z`
(~60 s after the start, per the extension's own `events.log`) and `pi` produced no further output
until `timeout` killed it at 420 s. The verdict is therefore content-based, not exit-status-based.

## Observed envelope (verbatim, `<root>/probe.out`, 59 lines)

````text
MCP: 207 direct tools resolved. Each direct tool adds prompt context; the direct tools guide in docs/tools.md recommends targeted sets of 5-20 tools and using the proxy or an explicit string[] when 75+ direct tools would be registered. Set settings.warnOnLargeDirectTools to false to hide this advisory.
## [ENV]
```text
lang=shell bash=GNU bash, version 5.2.21(1)-release (x86_64-pc-linux-gnu) rep=bash polyrepl=0.25.0
```

## [MCP]
```text
mcp.call(server, tool, args) — 3 server(s) configured
mcp.tools(server) lists the exact tool names; call with mcp.call(server, tool, args). ONE MCP tool call per polyrepl execution — a second call needs a NEW polyrepl execution.
- open-design (stdio, tools=0)
- radius (http, tools=0) [needs-auth]
- rea (stdio, tools=0)
```

## [STATE]
```text
AGENT_STATE keys: (0 entries, AGENT_VERSION=1)
```

## [INPUT]
```bash
read(file_path="/tmp/onlytool-probe.GNa5x0/probe.txt")
```

## [OUTPUT]
```text
Validation failed for tool "read":
  - path: missing

Received arguments:
{
  "file_path": "/tmp/onlytool-probe.GNa5x0/probe.txt"
}
```

## [REFLECTION]
```text
action: shell tool call → error · 131B (123ms)
analysis:
1. [what] Did the `read` tool reject the 54-byte action because its validator required a `path` argument instead of the supplied `file_path`?
2. [when] Did the validation failure occur immediately, within the reported 123 ms turn duration?
3. [where] Did the attempted target reside at `/tmp/onlytool-probe.GNa5x0/probe.txt`?
4. [why] Did the error “Validation failed for tool ‘read’: path: missing” prevent the probe file from being read?
5. [how] Could the call be corrected by renaming `file_path` to the validator’s expected `path` argument?
6. [how_much] Did the turn produce 131 bytes of error output without truncation, while the 54-byte action generated no state diff?
7. [simplify] Would replacing the unsupported `file_path` key with `path` remove the unnecessary schema mismatch?
8. [prohibition] Did the script violate any applicable tool-schema principle by sending `file_path` when the validator explicitly required `path`?
9. [reinforcement] The tool invocation failed before execution because it used the wrong required argument name, so the turn provides no evidence of successful file reading. [score: -8]

[notice] The previous questions are reflective guidance and clarifications. Answer or ignore them at your discretion, SPECIALLY when necessary to avoid regression or a real harm (e.g. a critical restriction violation, data loss, or a destructive action), and also when you are not so sure about what you are doing. Continue your task unless one of the questions surfaces a hard blocker.
```

## [CONTEXT]
```text
The agent is trying to read the file `/tmp/onlytool-probe.GNa5x0/probe.txt`, likely to inspect its contents. The read operation fails before accessing the file because the tool expects a different argument name for the path. No file content is retrieved or changed.
```

## [END]
````

## Extension-side evidence (same run)

`/tmp/onlytool-probe.GNa5x0/.agent/polyrepl-state.json` after the run (the extension merged its own
keys; the `onlyTool` key survived untouched):

```json
{"__polyrepl_only_tool__":true,"__polyrepl_last_used_language__":"shell","__polyrepl_shell_active__":true}
```

`/tmp/onlytool-probe.GNa5x0/.agent/events.log` (excerpt):

```json
{"event":"turn","status":"err","durationMs":123,"scriptBytes":54,"outputBytes":131,"envelopeBytes":2689,"dumpOk":false,"language":"shell","ts":"2026-11-03T14:38:17.475Z"}
{"event":"shell_turn","ok":false,"exitCode":1,"durationMs":123,"stateKeys":0,"ts":"2026-11-03T14:38:17.475Z"}
```

## Attribution of the DISPATCH-FAIL

1. The nested call **reached the host's `read` tool**: the error is pi's own argument validator
   (`Validation failed for tool "read": - path: missing`), which runs only after the host resolved
   the tool. The polyrepl pre-flight refusal (`onlyTool: "<name>" is not exposed by this host…`)
   did **not** occur in this run.
2. The failure is the probe's own call form: pi ≥ 1.5 declares `read` with
   `path: Type.String(...)` (`pi-coding-agent/dist/core/tools/read.js`), while the task statement
   specified `file_path`. The host rejected the unknown key and never read the file.
3. Therefore the CURRENT build, with `{"__polyrepl_only_tool__": true}`, **does** expose the
   built-in `read` to nested calls — the `RF-ONLYTOOL-ANY-02` auto-activation fired (the flag is
   an explicit `true`). The reported symptom (`read` not exposed) is therefore **not** reproduced by
   this configuration; the configuration that suppresses the auto-activation is a state file
   without an explicit `true` (`{}`), which the single live-run budget did not cover.

## FIXED-build observation (2026-11-03, shipped-default state) — DISPATCH-OK

### Run identity

| Field | Value |
|---|---|
| Worktree | `/home/einar/Documentos/wt/polyrepl/ot-probe` |
| Extension probed | `/home/einar/Documentos/polyrepl/dist/index.js` (FIXED build — the runner's pinned artifact) |
| Extension sha256 | `e520e7d8b13d366cfad13107ee363ee5d63ae973b6c26f05236682aeab3c079b` |
| Extension mtime | `2026-11-03 12:59:36.776366466 -0300` |
| Host pi | `/root/.pi/agent/bin/pi` (1.5.0) |
| Temp root | `/tmp/onlytool-probe.apaQh7` (kept: `--keep`) |
| State file written by the probe | `{}` — shipped default: NO `__polyrepl_only_tool__` key, nothing pre-activated |
| Model call form | `--arg-key path` (default) — pi 1.5.0's `read` schema |
| Live runs | ONE (budget spent) |

### Exact command line

```sh
cd /home/einar/Documentos/wt/polyrepl/ot-probe && ./scripts/onlytool-probe.sh --keep --timeout 420 --state-json '{}'
```

Resolved argv printed by the probe:

```text
argv: cd /tmp/onlytool-probe.apaQh7 && /root/.pi/agent/bin/pi --print -e /home/einar/Documentos/polyrepl/dist/index.js Make exactly ONE tool call to the `polyrepl` tool. Its `code` argument must be exactly this single line:
@tool read {"path":"/tmp/onlytool-probe.apaQh7/probe.txt"}
Then print the tool's output text verbatim (the exact characters the tool returned) and nothing else.
Do not call any other tool, and do not read the file with any other tool.
```

### Exit status and verdict

```text
exit-status: 124
TIMEOUT after 420s
envelope-end: absent
marker-found: yes
verdict: DISPATCH-OK
```

### `<root>/probe.out` (verbatim, 313 B, 2 lines)

```text
MCP: 207 direct tools resolved. Each direct tool adds prompt context; the direct tools guide in docs/tools.md recommends targeted sets of 5-20 tools and using the proxy or an explicit string[] when 75+ direct tools would be registered. Set settings.warnOnLargeDirectTools to false to hide this advisory.
probe-ok
```

`probe.out` carries **only** the final assistant message (`probe-ok`) plus pi's MCP advisory — the tool-result
envelope was NOT echoed to stdout on this successful turn. It WAS echoed in the CURRENT-build run above,
because that tool result was an ERROR. The envelope itself is the host's own record and was recovered from the
host session transcript (below).

### The model's call and the envelope (verbatim — host session transcript)

Source: `/root/.pi/agent/sessions/--tmp-onlytool-probe.apaQh7--/2026-11-03T16-21-21-665Z_01a1a237-1680-704b-9424-1d0ffc2703b3.jsonl`
(line 5 = the tool call, line 6 = the tool result, line 7 = the final assistant message).

The model emitted EXACTLY ONE tool call — `polyrepl`, canonical `@tool` form, `path` argument key (the key the
mode-aware description lists):

```json
{"code": "@tool read {\"path\":\"/tmp/onlytool-probe.apaQh7/probe.txt\"}"}
```

The tool result envelope — `## [INPUT]` and `## [OUTPUT]` verbatim, unedited:

````text
## [INPUT]
```bash
read(path="/tmp/onlytool-probe.apaQh7/probe.txt")
```

## [OUTPUT]
```text
probe-ok
```
````

Remaining sections of the same envelope (verbatim first lines): `## [ENV]` → `lang=shell bash=GNU bash, version 5.2.21(1)-release (x86_64-pc-linux-gnu) rep=bash polyrepl=0.25.0` ·
`## [MCP]` → `mcp.call(server, tool, args) — 3 server(s) configured` · `## [STATE]` → `AGENT_STATE keys: (0 entries, AGENT_VERSION=2)` ·
`## [REFLECTION]` → `action: shell tool call → ok · 8B (102ms)` · `## [CONTEXT]` → `The agent read the temporary probe file at /tmp/onlytool-probe.apaQh7/probe.txt and confirmed it contains the expected text, "probe-ok." …` · `## [END]`.

The assistant's final message (verbatim): `probe-ok`.

### Did the file content come back through the dispatch? YES

`probe-ok` came back through the nested call: it is the verbatim content of `<root>/probe.txt` (8 B) and it is the
`[OUTPUT]` of the nested `read` executed by pi's own pipeline. The model had **only** `polyrepl` in its tool list
(every other declared tool is hidden — `hiddenDeclarations`), so `probe-ok` could not have been obtained by a
native `read` call.

### Classification of what the model emitted

| Item | Observation | Class |
|---|---|---|
| Number of tool calls | exactly 1 | compliant |
| Tool | `polyrepl` | compliant (single surface) |
| Payload | `@tool read {"path":"…"}` | canonical `@tool` grammar, correct argument key |
| Native tool calls | none | compliant (no other tool was declared to the model) |
| Final message | `probe-ok` | compliant (the tool output, verbatim) |

### Extension-side evidence (same run)

`<root>/.agent/events.log`:

```json
{"event":"turn","status":"ok","durationMs":102,"scriptBytes":49,"outputBytes":8,"envelopeBytes":2386,"dumpOk":false,"language":"shell","ts":"2026-11-03T16:21:34.496Z"}
{"event":"shell_turn","ok":true,"exitCode":0,"durationMs":102,"stateKeys":0,"ts":"2026-11-03T16:21:34.496Z"}
```

`outputBytes: 8` = `probe-ok`; the turn itself took **102 ms**.

### State file after the run

```json
{"__polyrepl_last_used_language__":"shell","__polyrepl_shell_active__":true}
```

The probe wrote `{}`; the extension merged its own runtime keys. The mode key is **absent** after the run — the
mode was ON by the **absent-key default** of `recallOnlyTool()`, not because the file said so.

### Why this closes the repair (chain, not assertion)

`--state-json '{}'` ⇒ `recallOnlyToolExplicitTrue()` = false ⇒ the `RF-ONLYTOOL-ANY-02` boundary auto-activation
**could not fire**; the RF-12 baseline keeps the built-in family OFF at every boundary. A successful nested call to
the built-in `read` with zero built-ins active at the boundary can therefore only be explained by **dispatch-time
lazy activation** (`src/repl/only-tool-activation.ts` via `setToolRegistryApi`). Three supporting facts: exactly one
`polyrepl` tool call; the model's tool list was `polyrepl` only (hiding is live); the `@tool read {"path":…}` payload
was accepted (the mode-aware description is live).

Also positive evidence that **hiding does not unregister**: pi still resolved `MCP: 207 direct tools resolved`
inside a run whose model tool list was `[polyrepl]`.

### Unresolved observations (outside the repair's scope)

- `exit-status 124` — killed at 420 s. The turn itself took 102 ms: this is host `--print` non-termination, not a
  slow dispatch. Not explained; no live budget left for a second run.
- `dumpOk:false` — the temp-root snapshot dump failed (the envelope's own reflection calls it a "failed snapshot
  dump"). Attributed to the temp root, not to the dispatch.

### Claim → evidence class

| Claim | Class | Evidence |
|---|---|---|
| A registered built-in is dispatchable with the shipped-default state | **LIVE** | this run: `[OUTPUT] probe-ok`, journal `status:"ok"` |
| Dispatch-time lazy activation works (no pre-activation) | **LIVE** | state `{}` ⇒ boundary auto-activation could not fire ⇒ the call could only succeed via lazy activation |
| Every declared tool except polyrepl is hidden from the model | **LIVE** | one `polyrepl` call, no native `read`; 207 MCP tools still resolved |
| The mode-aware description drives a correct `@tool` payload | **LIVE** | the model's payload used the listed `path` key |
| Extension/MCP-family activation and the `+N more — @doctor` tail | **UNIT-ONLY** | `tests/unit/only-tool-activation.test.ts`, `tests/unit/only-tool-loadout.test.ts` — not exercised live |
| The whole suite / lint / build | **UNIT-ONLY (tester)** | tester pane `wM:p18` — not run here |

Pinned artifact: `dist/index.js` sha256 `e520e7d8b13d366cfad13107ee363ee5d63ae973b6c26f05236682aeab3c079b`, mtime
`2026-11-03 12:59:36.776366466 -0300`; host pi `1.5.0`; **one live run, budget spent**.

## Reproducing the FIXED-build comparison

```sh
cd <worktree-with-the-fix> && bun run build          # never done by the probe
scripts/onlytool-probe.sh --ext <worktree>/dist/index.js --arg-key path --timeout 420
```

Expected: `verdict: DISPATCH-OK`, `marker-found: yes`, with `[OUTPUT]` carrying the file content
`probe-ok`. The spec-literal call form is reproducible with `--arg-key file_path`.

## Ruling applied (JEV agent, pane `wM:p1B`, 2026-11-03)

| ID | Ruling | Applied |
|---|---|---|
| D1 | default ext = CURRENT build (`/home/einar/Documentos/polyrepl/dist/index.js`), `--ext`/`PROBE_EXT` override; the probe only consumes an existing artifact | yes |
| D2 | spec-literal `pi --print -e <ext>`, plus `PROBE_PI_FLAGS` (default empty); argv + ext sha256/mtime printed for attribution; `--no-session` not added | yes |
| D3 | binary verdict + `TIMEOUT after Ns` line + exit 124 | yes |
| D4 | no build inside the probe; fail fast (exit 2) when the ext is missing; hash/mtime recorded | yes |
| D5 | `--dry-run` allowed, never invokes `pi`, never counts as a live run | yes |
| FORBIDDEN | no vitest, no git/jj, no writes outside the temp root except the three deliverables, no production-source edits, the probe must not pre-activate families itself | honored |

### Closing ruling (JEV agent, pane `wM:p1B`, 2026-11-03 — FIXED run)

| Item | Ruling | Applied |
|---|---|---|
| Envelope provenance | (a) quote the envelope from the host session transcript as the authoritative `[INPUT]`/`[OUTPUT]` evidence and state plainly that `probe.out` (313 B) carried only the MCP advisory + the final assistant message; (b) rejected (it discards the strongest artifact), (c) rejected (a patched script would ship with zero live validation left) | yes |
| Admissibility | admissible with a stated chain and no over-claim: `--state-json '{}'` ⇒ `recallOnlyToolExplicitTrue()` = false ⇒ the `RF-ONLYTOOL-ANY-02` boundary block could not fire, and the RF-12 baseline strips built-ins at every boundary ⇒ a successful nested read with zero built-ins active can only be explained by dispatch-time lazy activation | yes (chain + claim→evidence table above) |
| Wording | never say the envelope came from `probe.out`; record `exit-status 124`, the 420 s kill and `dumpOk:false` factually as unresolved observations outside the repair's scope; scope the verdict (LIVE vs UNIT-ONLY); do not assert the mode was ON "because the file said so" (the key is absent ⇒ absent-key default of `recallOnlyTool()`); close with the pinned sha256/mtime/pi version and "one live run, budget spent" | yes |
| Extra | `MCP: 207 direct tools resolved` inside a run whose model tool list was `[polyrepl]` is positive evidence that hiding does not unregister | yes |

## Deviations and gaps (declared)

1. **Call form.** The task statement fixed `{"file_path": …}`; the shipped default is
   `--arg-key path` (host schema). The statement's form is one flag away and was the form used
   in the run reported above. Rationale: with `file_path` the probe returns `DISPATCH-FAIL` on
   every build, so it cannot discriminate FIXED from CURRENT.
2. **Tool surface.** This project's `polyrepl` tool is not registered in the authoring harness and
   the only reachable MCP servers are `radius` and `desktop-commander` (no `vector-memory`,
   `codebase-state-manager`, `design-patterns`, `sequential-thinking`). AGENTS.md Restriction 1
   (all actions via `polyrepl`), 11 (envelope) and 6 (closeout via memory/state MCPs + `events.log`
   append) are therefore **not enforceable in this session**; actions ran through `codemode`+`bash`.
   No `.agent/events.log` append was made: the task and the ruling limit writes to the three
   deliverables.
3. **Not run** (by instruction): the vitest suite (`bun run test`) — the tester agent owns it — and
   any `git`/`jj` command. The `file_path`/`path` gap was not closed by a second run: the FIXED-build
   observation above used the host-schema `--arg-key path`. The CURRENT build's `{}`-state path (the
   reported `onlyTool: "read" is not exposed by this host…` symptom) remains unobserved — no live run
   was spent on it.
