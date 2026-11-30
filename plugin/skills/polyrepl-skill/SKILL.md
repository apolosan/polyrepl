---
name: polyrepl-skill
description: "How the polyrepl tool works and how to call it correctly. Single polyglot REPL tool (six backends: shell, Lua, Python, JavaScript, Julia, Common Lisp/SBCL): activation and visibility, the /polyrepl meta-command subdomains, call parameters (code, timeout_ms, memory_query), how to determine the ACTIVE language before writing a line of code, per-backend helper namespaces, AGENT_STATE persistence, envelope section reading under any UI locale, output caps (50KB/2000 lines), and recovery from wrong-language compile errors, timeouts and MCP budget exhaustion. Use when polyrepl is not detected automatically, when a call fails with a syntax/compile error, when the active language is unclear, or before any action that must run through the tool."
---

## ⛔ Diretriz AGENTS.md — obediência absoluta

Esta skill NÃO substitui, sobrepõe nem suspende `AGENTS.md` (raiz e aninhados). É PROIBIDO desobedecer, esquecer, descumprir, subverter ou contornar qualquer diretriz de `AGENTS.md` ao usar esta skill. Em conflito, `AGENTS.md` vence e a divergência deve ser registrada explicitamente.

## 1. What the tool is

`polyrepl` is ONE tool with six interchangeable language backends. There are no `luarepl` / `pyrepl` / `jsrepl` tools.

| Fact | Value |
|---|---|
| Tool name | `polyrepl` |
| One call | one script, one interpreter turn, one envelope |
| Backends | `shell` (POSIX bash), `lua`, `python` (living ipykernel), `js` (Node), `julia`, `lisp` (SBCL) |
| Selection | a persisted hint, changed ONLY by `/polyrepl <lang> on` — never by a call parameter |
| Fallback with no hint | JavaScript |
| Meta-command | `/polyrepl` (user-issued; the agent cannot run it) |

The agent cannot switch language, toggle tool families or change locale from inside a call. Those are user actions; ask for them explicitly.

> Source divergence, recorded on purpose: `tool.description` (en-US) says the no-hint fallback is JavaScript (RF-140), while `tool.guideline.7` still says the fallback is `lua`. Use the persisted hint, and treat the envelope as authoritative when the two disagree.

## 2. Step 0 — confirm the tool is visible

Some models fail to detect the tool and start improvising with shell/read/write tools. Do not do that.

| Situation | Correct action |
|---|---|
| `polyrepl` is in the tool list | Use it for every action. Skip this table. |
| Not in the tool list, or calls rejected | Tell the user to run `/polyrepl on` (restores the tool itself). |
| Tool present but built-in/extension families were disabled | Ask for `/polyrepl builtin on` and/or `/polyrepl extension on`. |
| Unclear state | Ask the user to run bare `/polyrepl` — it prints a live menu with version, language, locale and every subdomain. |
| User wants a different language | Ask for `/polyrepl <lang> on` (`<lang>` = lua, python, js, julia, lisp, shell) (languages are auto-exclusive). |

Visibility is persisted: `__polyrepl_tool_active__` in `.agent/polyrepl-state.json`. A lockout guard prevents polyrepl + builtins + extensions from all being off at once, so an empty tool list means the request must go to the user.

Other subdomains (user-issued, no code execution): `locale [<id>]`, `learning on|off|top-k|min-samples|mode`, `reflection on|off`, `async on|off`, `strict-follow [reflection|recommended_actions] on|off`, `libraries install|status`, `binaries install|status`, `caps [learn|json]`, `clm on|off`, bare `on|off`.

## 3. Step 1 — determine the ACTIVE language before scripting

This is the single most common failure: valid code in the wrong language, which compiles nowhere and returns nothing.

| Source | Authority |
|---|---|
| Persisted hint `__polyrepl_last_used_language__` in `.agent/polyrepl-state.json` | Sole source of truth |
| First section of the previous envelope (`[ENV]` / `[AMBIENTE]`) | Observed reality; e.g. `lua=Lua 5.5 rep=lua5.5 -i polyrepl=0.30.5` |
| Any other key in the same state file (e.g. `language`) | Legacy/stale — observed `"language":"julia"` while the session ran Lua |
| The conversation transcript, the previous model's code, the project's stack | NEVER evidence |

Wrong-language signature (nothing executes):

```text
[OUTPUT]/[SAIDA]
[DUMP][ERROR] compile: <lang>repl_turn:<line>: syntax error near '<token>'
```

(e.g. `luarepl_turn:1: syntax error near 'r'` for JavaScript sent to a Lua REPL.) Fix = resend in the active language. Retrying the same code is guaranteed to fail again.

If you need to switch backends for a real technical reason, explain it and ask the user for the `/polyrepl <lang> on` command.

## 4. Step 2 — call contract

| Parameter | Type | Rules |
|---|---|---|
| `code` | string, required | The whole script for THIS turn. There is no partial/streaming mode. |
| `timeout_ms` | integer, optional | min 100, default 120000, max 1800000 (30 min). Raise it up front for installs, builds and full suites; a call that expires returns no usable output. |
| `memory_query` | string, optional, max 500 chars | Question answered by the memory sub-LLM in the same envelope's `[MEMORY]`/`[MEMORIA]` section, citing stored memories. Use it instead of guessing a past decision. |
| `language` | — | REMOVED from the schema. Passing it is silently ignored. |

Rules that prevent most bad calls:

1. One intent per call; keep data in kernel variables, print only what you need (print-gating).
2. Exactly ONE MCP tool execution per call: `mcp.call(server, tool, args)` in Lua/Python/JS/Julia, `mcp_call '<server>' '<tool>' '<json>'` in shell. A second execution returns `turn_budget_exhausted`; discovery (`mcp.servers()`, `mcp.tools(server)`) is free.
3. Output is capped at 50 KB / 2000 lines with a truncation notice. Write large payloads to a file and print a slice (`head`/`tail`, `text.peek`).
4. `AGENT_STATE` survives turns across calls AND across language switches (canonical JSON bridge). Register context there before returning.

## 5. Step 3 — where helpers live in each backend

The `[HELPERS]`/`[AJUDANTES]` block lists the session's advertised surface as dotted names (`fs.read_file`, `sh.run`, `json.encode`, `state.get`). Those names are namespaced differently per backend — a wrong guess is `nil`/`undefined`, not an error.

| Backend | Helper access | Status |
|---|---|---|
| Lua | flat globals: `fs.read_file(...)`, `sh.run(...)`, `state.get(...)`; `helpers` is ONLY discovery (`helpers.list()`, `helpers.search(kw)`, `helpers.help(name)`) — `helpers.fs` is `nil` | Verified in this project |
| JavaScript | `helpers.fs.read_file(...)` (`globalThis.helpers`), `AGENT_STATE` local | Source-documented, not executed here |
| Python | `import helpers` then `helpers.fs.read_file(...)`; packs are attributes of `helpers` | Source-documented, not executed here |
| Julia | `helpers.fs.read_file(...)` (namespace parity with JS) | Source-documented, not executed here |
| Shell | `mcp_call` function; helper dirs injected via `POLYREPL_HELPERS_DIR` when present | Partially documented |
| SBCL | helper module loaded from `src/sbcl/helpers.lisp`; namespace not verified — read the envelope catalog first | Not verified |

Discipline: probe once per session before a batch that depends on a pack —
Lua `print(type(fs), type(sh), type(state))`; JS `console.log(typeof helpers.fs)`; Python `print(type(helpers.fs))`.
`helpers.list()` returns a flat array of dotted names (128 entries in the observed session); `helpers.search('<kw>')` returns matching entries; `helpers.help('<name>')` returns the doc line. The advertised catalog can be broader than what a given session really exposes — the probe is authoritative.

## 6. Step 4 — read the envelope

Section labels follow the UI locale (`__polyrepl_ui_locale__`, default `en-US`; `pt-br` also shipped). Same content, translated labels:

| en-US | pt-BR | Use |
|---|---|---|
| `[ENV]` | `[AMBIENTE]` | active language/runtime, version, backend path — read this FIRST |
| `[HELPERS]` | `[AJUDANTES]` | one-shot helper catalog for this session |
| `[STATE]` | `[ESTADO]` | `AGENT_STATE` top-level keys |
| `[INPUT]` | `[ENTRADA]` | the script actually executed (echo) |
| `[OUTPUT]` | `[SAIDA]` | only the bytes your script printed; errors land here as `[DUMP][ERROR]` / `[DUMP][ERRO]` |
| `[REFLECTION]` | `[REFLEXAO]` | post-execution analysis; may carry a mandatory-action notice |
| `[CONTEXT]` | `[CONTEXTO]` | rolling narrative context |
| `[MEMORY]` | `[MEMORIA]` | answer to `memory_query` |
| `[MCP]`, `[SITUATION]`, `[LEARNING]`, `[RECOMMENDED_ACTIONS]` | `[MCP]`, `[SITUACAO]`, `[APRENDIZADO]`, `[ACOES_RECOMENDADAS]` | discovery, environment narrative, learner stats, advisory next actions |
| `[DUMP]`, `[END]` | `[DUMP]`, `[FIM]` | snapshot status, end of envelope |

Read `[OUTPUT]`/`[SAIDA]` for results and `[ENV]`/`[AMBIENTE]` for the runtime. Never assume success from the absence of an error string — the absence of the printed value is the signal.

## 7. Failure table

| Symptom in the envelope | Cause | Fix |
|---|---|---|
| `compile: ... syntax error near '<x>'` | code written in an inactive language | identify the active language from `[ENV]`, rewrite the script |
| `[OUTPUT]` empty, exit status present | nothing printed | print the value(s) you need; output is print-gated |
| `nil` / `undefined` helper | wrong namespace for this backend | probe (`type(fs)` vs `type(helpers.fs)`) |
| `turn_budget_exhausted` | second MCP execution in one call | move it to the next call |
| timeout / truncated output | `timeout_ms` too small, or oversized output | raise `timeout_ms`; write to file and print a slice |
| tool absent / rejected | tool or tool family disabled by the user | ask for `/polyrepl on`, `/polyrepl builtin on`, `/polyrepl extension on` |
| reflection notice demanding action | `strict-follow` is on | act on at least one item, or report why it is unsafe |

## 8. Minimal recipes

Session probe (Lua, verified shape): `print(type(fs), type(sh), type(json), type(state), type(AGENT_STATE))`.

Read a slice instead of a whole file: `print((fs.read_file(path, {head = 40})))` — catalog-advertised option `head`/`tail`.

Run a command and keep the exit code: `local out, code = sh.run('jj st')` then `print(code, #out)`.

One MCP call per turn: `print(tostring(mcp.call('ripgrep', 'search', {pattern = 'foo'})))` — verify the exact tool name with `mcp.tools('ripgrep')` first.

Persist the turn: `state.set('my_turn_note.decision', 'why')` (dotted path) or `state.context_register(title, body, meta)` for mnemonic context.

## 9. Checklist before claiming a turn is done

- [ ] `polyrepl` was the only action surface; no shell/read/write tool substituted.
- [ ] The script matched the language shown in `[ENV]`/`[AMBIENTE]`.
- [ ] `[OUTPUT]`/`[SAIDA]` contains the evidence, not just absence of error.
- [ ] No `[DUMP][ERROR]`/`[DUMP][ERRO]`, no silent truncation.
- [ ] Context registered in `AGENT_STATE` for the next turn.
- [ ] Any limitation (unverified helper, missing tool, disabled feature) was stated, not hidden.

## Referências Consultadas

| Source | What it supports |
|---|---|
| `src/tools/polyrepl.ts` (schema, `name`, `parameters`, `promptGuidelines`) | tool name, the three parameters and their limits, the removed `language` parameter |
| `src/i18n/catalogs/en-us.ts` and `pt-br.ts` (`tool.description`, `tool.guideline.1..8`) | the canonical description of the tool shown to models, helper/MCP/timeout/state rules |
| `src/tools/builtin-toggle.ts` (header subdomain inventory) | the `/polyrepl` subdomains: languages, `builtin`, `extension`, `locale`, `learning`, `reflection`, `async`, `strict-follow`, `libraries`, `binaries`, `caps`, `clm`, bare `on|off` |
| `.agent/polyrepl-state.json` (observed) | `__polyrepl_tool_active__`, `__polyrepl_last_used_language__`, stale `language` key, `__polyrepl_ui_locale__` |
| `src/repl/truncate.ts` (`DEFAULT_MAX_LINES`, `DEFAULT_MAX_BYTES`) | 2000 lines / 50 KB output cap |
| `src/js/bridge.mjs` (helpers loading, `AGENT_STATE`/`helpers` locals) | JavaScript namespace |
| `src/python/preamble.py` (`import helpers`) and `src/python/helpers/` | Python namespace |
| `src/julia/bridge.jl` (namespace parity comment) | Julia `helpers.*` |
| `src/shell/bridge.mjs` (`mcp_call`, `POLYREPL_HELPERS_DIR`, AGENT_STATE snapshot) | shell surface |
| `src/sbcl/bridge.lisp` (`load-helpers`) | SBCL helper module location |
| `tests/REQUIREMENTS.md`, `AGENTS.md` | RF/RNF traceability and the project's binding action rules |

## Claude Code host (plugin)

The same engine runs as a Claude Code plugin and shares `<project>/.agent/` with the pi extension, so state, language hint, learning data and toggles set in one host are honoured by the other.

| pi | Claude Code |
|---|---|
| tool `polyrepl` | `mcp__plugin_polyrepl_repl__polyrepl` |
| `/polyrepl <args>` | `/polyrepl:polyrepl <args>` |
| `/clm <args>` | `/polyrepl:clm <args>` |
| builtins removed from the active set | built-in tools denied by a PreToolUse hook with a reason pointing to polyrepl |
| `[REFLECTION]` sub-LLM = pi's model registry | `ANTHROPIC_API_KEY` Messages API, else `claude -p` (setting `subllm_model`) |
