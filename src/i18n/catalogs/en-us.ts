// RF-321/RF-326: en-US message catalog (the baseline locale; default).
// Every key here MUST also exist in pt-br.ts with the same `{placeholder}` set
// (RF-326 — tested by i18n-core.test.ts).
export const enUs: Record<string, string> = {
  // Menu (RF-330)
  "menu.title": "polyrepl extension menu",
  "menu.subtitle": "polyrepl is a single consolidated tool — one REPL over {backends}, auto-exclusive switching.",
  "menu.version": "version",
  "menu.statusHeading": "Status",
  "menu.status.activeRepl": "Active REPL backend",
  "menu.status.tool": "polyrepl tool",
  "menu.status.learning": "Unsupervised learner",
  "menu.status.async": "Async mode",
  // RF-CLM-STATUS-METRICS: CLM (Context Lifecycle Manager) status row labels.
  "menu.status.clm": "CLM mode",
  "menu.status.clmDelegated": "pi-clm (delegated)",
  "menu.status.clmTool": "CLM tool",
  "menu.status.clmSession": "CLM session",
  "menu.status.clmDoc": "CLM document",
  "menu.status.clmRev": "CLM revision",
  "menu.status.clmBlocks": "CLM blocks",
  "menu.status.clmPending": "CLM pending edits",
  "menu.status.clmManaged": "CLM managed tokens",
  "menu.status.clmInjected": "CLM tokens injected into LLM",
  "menu.status.clmMirror": "CLM mirror file",
  "menu.status.clmProtected": "CLM protected blocks",
  "menu.status.clmRoles": "CLM role breakdown",
  "menu.status.builtins": "Built-in tools active",
  "menu.status.extensions": "Other-extension tools active",
  "menu.status.locale": "UI locale",
  "menu.status.yes": "yes",

  "menu.status.activeOfTotal": "active/total",
  "menu.status.no": "no",
  "menu.commandsHeading": "Commands",
  "menu.cmd.builtin": "builtin activate|on | deactivate|off",
  "menu.cmd.clm": "clm on|off|debug|status",
  "menu.cmd.clm.detail": "Toggle the Context Lifecycle Manager (live mirror + live_context_tool). Persists in .agent/polyrepl-state.json.",
  "menu.cmd.builtin.detail": "Restore or remove pi built-in tools (extensions + polyrepl tool remain).",
  "menu.cmd.tools": "tools activate|on | deactivate|off",
  "menu.cmd.tools.detail": "Toggle BOTH tool families (builtin + extension) in one command.",
  "menu.cmd.extension": "extension activate|on | deactivate|off",
  "menu.cmd.extension.detail": "Restore or remove tools from other extensions/MCP (polyrepl tool remains).",
  "menu.cmd.lua": "lua activate|on | deactivate|off",
  "menu.cmd.lua.detail": "Switch the polyrepl tool backend to Lua (python auto-off, auto-exclusive).",
  "menu.cmd.python": "python activate|on | deactivate|off",
  "menu.cmd.python.detail": "Switch the polyrepl tool backend to Python (lua auto-off, auto-exclusive).",
  "menu.cmd.js": "js activate|on | deactivate|off",
  "menu.cmd.js.detail": "Switch the polyrepl tool backend to JavaScript via Node.js >= 18 (auto-exclusive).",
  "menu.cmd.julia": "julia activate|on | deactivate|off",
  "menu.cmd.julia.detail": "Switch the polyrepl tool backend to Julia (requires Julia 1.10+).",
  "menu.cmd.lisp": "lisp activate|on | deactivate|off",
  "menu.cmd.lisp.detail": "Switch the polyrepl tool backend to Common Lisp via SBCL.",
  "menu.cmd.language": "language [<id>]",
  "menu.cmd.language.detail": "List available UI locales, or switch to <id> (pt-br | en-us).",
  "menu.cmd.panel": "panel [status|commands|toggles|settings]",
  "menu.cmd.panel.detail": "Open the interactive control panel (falls back to this menu when headless).",
  "menu.cmd.toolOnOff": "on | off | activate | deactivate",
  "menu.cmd.toolOnOff.detail": "Toggle the polyrepl tool in/out of the active set (lockout guard keeps builtins/extensions).",
  "menu.cmd.learning": "learning on|off|activate|deactivate",
  "menu.cmd.reflection": "reflection on|off",
  "menu.cmd.reflection.detail": "Turn the [REFLECTION] section off to skip the sub-LLM analysis; the learner corpus stops growing while it is off.",
  "menu.cmd.learning.detail": "Unsupervised learner: telemetry + patterns. ON by default; .agent/polyrepl-state.json; 20-turn floor.",
  "menu.cmd.libraries": "libraries install|status",
  "menu.cmd.libraries.detail": "Provision the libraries of docs/LIBRARIES_REPORT.md into the REPL interpreter. Synchronous.",
  "menu.cmd.binaries": "binaries install|status",
  "menu.cmd.binaries.detail": "Provision the Julia and SBCL toolchains for JULIAREPL/LISPREPL. Synchronous.",
  "binaries.usage": "Usage: /polyrepl binaries install|status",
  "binaries.status.header": "Toolchain provisioning status:",
  "binaries.status.missing": "not provisioned",
  "binaries.install.done": "Toolchain provisioning finished — installed: {installed}; already ready: {ready}; failed: {failed}.",
  "binaries.auto.failed": "polyrepl: automatic Julia/SBCL provisioning failed for {tools}; run /polyrepl binaries install to see the reason.",
  "menu.tip": "tip: bare /polyrepl is read-only — never mutates the active set.",
  "libraries.usage": "Usage: /polyrepl libraries install|status",
  "libraries.install.done": "Libraries install finished — installed: {installed}; already present: {present}; failed: {failed}.",
  "libraries.install.blocked": "Libraries install is disabled by the environment policy",
  "libraries.status.header": "Library provisioning status:",
  "libraries.status.ready": "boot-overlay",
  "libraries.auto.installed": "polyrepl: the libraries of docs/LIBRARIES_REPORT.md were installed for this project (first run after install).",

  // Envelope section labels (RF-330-b / RF-348) — localized at RENDER time.
  // The parser uses canonical English (`section.label`); the rendered `## [LABEL]`
  // header uses the localized translation. Wired in `src/repl/envelope.ts`.
  "env.section.ENV": "ENV",
  // RF-NMCP-010: native MCP surface (one-shot [MCP] section).
  "env.section.MCP": "MCP",
  "mcp.section.header": "mcp.call(server, tool, args) — {count} server(s) configured",
  "mcp.section.hint": "mcp.tools(server) lists the exact tool names; call with mcp.call(server, tool, args). ONE MCP tool call per polyrepl execution — a second call needs a NEW polyrepl execution.",
  "mcp.section.empty": "no MCP servers configured — add .pi/mcp.json, .pi/.mcp.json or .pi/mcp-adapter.json",
  "mcp.section.state.off": "off",
  "mcp.section.state.auth": "needs-auth",
  "mcp.section.state.direct": "direct",
  "env.section.HELPERS": "HELPERS",
  "env.section.LEARNING": "LEARNING",
  "env.section.STATE": "STATE",
  "env.section.QUEUE": "QUEUE",
  "env.section.INPUT": "INPUT",
  "queue.running": "running",
  "queue.test": "test",
  "queue.completed": "completed",
  "queue.none": "none",
  "queue.promoted": "Turn still running after {seconds} s: promoted to async job {id}. Its result lands in the job ledger; read it with helpers.jobs.output(\"{id}\") (shell: jobs_output {id}) and retire it with helpers.jobs.ack(\"{id}\").",
  "queue.push": "polyrepl async job {id} ({kind}) finished: {status}. Read it with helpers.jobs.output(\"{id}\").",
  "queue.refused_test": "Test executor detected ({detected}); use helpers.test.run(command) — tests always run in the async test lane while /polyrepl async is on.",
  "queue.note.ignored": "ignored request {name}: {reason}",
  "queue.note.killed": "killed {id}",
  "queue.note.not_running": "{id} is not running; kill ignored",
  "queue.note.test_started": "test.run started {id}",
  "queue.note.test_joined": "test.run joined the identical running test {id}",
  "queue.note.test_refused": "test.run refused: test lane busy with {id}",
  "notice.async.on": "async: on (turns over 40 s become jobs; tests run in the job lane)",
  "notice.async.off": "async: off (every turn is synchronous)",
  "notice.async.invalid": "usage: /polyrepl async on|off",
  "notice.async.auto_off": "async: off (turned off automatically: {label} writes AGENT_STATE inside the turn, so it cannot run as a job)",
  "menu.cmd.async": "async on|off",
  "menu.cmd.async.detail": "Turns that pass 40 s become background jobs listed in [QUEUE]; tests always run in the job lane.",
  "env.section.OUTPUT": "OUTPUT",
  "env.section.REFLECTION": "REFLECTION",
  "env.section.CONTEXT": "CONTEXT",
  "env.section.DUMP": "DUMP",
  "env.section.END": "END",
  "env.section.GOAL": "GOAL",
  "env.section.CLM": "CLM",
  "clm.index.empty": "(no context index yet)",
  "env.section.MEMORY": "MEMORY",

  // Language subdomain (RF-322/323/327)
  "language.listHeader": "Available UI locales",
  "language.activeMarker": "active",
  "language.available": "Switch with: /polyrepl language <id>",
  "language.switched": "UI locale set to {id} ({label}).",
  "language.already": "UI locale is already {id} ({label}) — no change.",
  "language.invalid": "Unknown UI locale: {id}.",
  "language.invalidAvailable": "Available locales: {ids}.",

  // Builtin subdomain (RF-110/111)
  "builtin.alreadyOff": "polyrepl builtin: already deactivated — nothing to do.",
  "builtin.deactivated": "polyrepl builtin: {count} built-in tool(s) DEACTIVATED; {remaining} active (polyrepl tools + extensions/MCP).",
  "builtin.nothingToRestore": "polyrepl builtin: nothing to restore — all already active.",
  "builtin.restored": "polyrepl builtin: {count} built-in tool(s) RESTORED; {remaining} active in total.",

  // Extension subdomain (RF-120/121)
  "extension.alreadyOff": "polyrepl extension: nothing to deactivate — all already inactive.",
  "tools.enabled": "polyrepl tools: BOTH tool families are now ON — builtin and extension tools active.",
  "tools.disabled": "polyrepl tools: BOTH tool families are now OFF — builtin and extension tools removed.",
  "extension.deactivated": "polyrepl extension: {count} tool(s) from other extensions DEACTIVATED; {remaining} active (polyrepl tools + built-ins).",
  "extension.nothingToRestore": "polyrepl extension: nothing to restore — all already active.",
  "extension.restored": "polyrepl extension: {count} tool(s) from other extensions RESTORED; {remaining} active in total.",

  // REPL language toggle (RF-335) — messages are prefixed [LUAREPL]/[PYREPL] in the handler.
  "repl.activated": "polyrepl {lang}: {tool} ACTIVE ({other} auto-off, mutually exclusive). {total} tools active.",
  "repl.selected": "{label} selected",
  "repl.alreadyActive": "polyrepl {lang}: {tool} already active — hint updated + activeTools re-applied ({other} auto-off, mutually exclusive; cache-flush ensures live routing reflects the new hint immediately).",
  "repl.switchedOff": "polyrepl {lang}: OFF -> {other} ON (auto-exclusive; the polyrepl tool stays active). {detail}",
  "repl.usage": "usage: /polyrepl lua|python|js|julia|lisp on|off|activate|deactivate (auto-exclusive: on = switch to <lang>; off = switch to the complement; the polyrepl tool is never deactivated)",

  // Tool activation (RF-189)
  "tool.alreadyActive": "polyrepl tool: already active — no change (idempotent).",
  "tool.alreadyInactive": "polyrepl tool: already inactive — no change (idempotent).",
  "tool.active": "polyrepl tool: ACTIVE (re-added to active set; {total} tools active).",
  "tool.inactive": "polyrepl tool: INACTIVE (removed from active set; L3 guard will auto-activate builtins+extensions in before_agent_start). {total} tools active.",
  "tool.lockoutReadded": "polyrepl re-added: the active tool set was empty (lockout prevention). Intent flags unchanged — run /polyrepl on to restore it.",

  // Command description (RF-324) — static at registration time; locale-reactive via getter on the wrapper object.
  "cmd.description": "Controls pi tools and switches the single consolidated polyrepl tool between the Lua and Python backends. Subcommands: '/polyrepl builtin|extension|lua|python|language|learning|on|deactivate|off [locale]'. The polyrepl tool is preserved by builtin/extension toggles; lua/python modes are auto-exclusive (activating one switches the other off). The unsupervised learner (telemetry + pattern capture + consolidation) is OFF by default and toggled via '/polyrepl learning on|off'.",

  // Tool description (RF-325) — locale-reactive getter on polyreplTool.
  "tool.description": "Polyglot REPL execution: pass `code` and (optionally) `timeout_ms`. The tool routes to the backend selected by the persisted hint (set by `/polyrepl <lang> on|off`); the fallback when no hint exists is the Lua REPL on every platform (RF-140, amended 2026-11-20). Use polyrepl for EVERY action on the system (file read/write/edit/search/execution/build/tests) — it replaces granular tools AND the previous separate luarepl/pyrepl tools. Prefer the bundled helpers over raw stdlib: the polyrepl guidelines list the verified ones for the active REPL, in its own spelling. MCP servers configured in .pi/mcp.json/.mcp.json/mcp-adapter.json are NATIVE: call mcp.call('<server>', '<tool>', args) in Lua/Python/JS, mcp_call in shell (no helper pack, no agent round-trip); ONLY ONE MCP tool execution is allowed per polyrepl invocation — a second one requires the next polyrepl execution. AGENT_STATE persists across turns inside the kernel; print only what you need to see.",
  "tool.guideline.1": "Use polyrepl for EVERY action on the system (file read/write/edit/search/execution/build/tests) — it replaces granular tools AND the previous separate luarepl/pyrepl tools.",
  "tool.guideline.2": "Use polyrepl state rules: keep data in the kernel's session variables (Python: AGENT_STATE, Lua: AGENT_STATE) which persist across turns; print only what you need to see.",
  "tool.guideline.3": "Use polyrepl for inspection discipline: check metadata first (Python: type(x), len(x); Lua: type(t), #t, sliced previews) — never dump raw data.",
  "tool.guideline.4": "Within polyrepl, use these helpers BEFORE raw stdlib. The list is generated for the ACTIVE REPL and every name and return shape is verified there: {card}",
  "tool.guideline.5": "MCP is native and transparent: mcp.call('<server>', '<tool>', args) in Lua/Python/JS, mcp_call '<server>' '<tool>' '<json>' in shell; mcp.servers()/mcp_tools list what is configured — no helper pack and no polyrepl round-trip. LIMIT: exactly ONE MCP tool execution per polyrepl invocation (discovery is free); a second call returns turn_budget_exhausted and must wait for the next polyrepl execution.",
  "tool.guideline.6": "polyrepl timeout_ms is parametrizable: min 100 ms, default 120000 ms (2 min), max 1800000 ms (30 min). Raise this when the script is expected to take longer than the default (e.g. npm install, cargo build, multi-step pipelines).",
  "tool.guideline.7": "polyrepl routes by STATE: the persisted hint in `.agent/polyrepl-state.json` (set ONLY by `/polyrepl <lang> on|off`) is the SOLE source of truth. DEFAULT_REPL ('lua' on every platform) is the no-hint fallback (RF-140, amended 2026-10-15). The per-call `language` parameter is REMOVED from the schema (RF-184 strict revision); legacy callers passing 'language' are silently ignored — agents and sub-agents MUST NOT execute Lua when the persisted hint is Python, and MUST NOT execute Python when the hint is Lua. There is no content-based detection: sending Lua syntax to a Python-active REPL is the agent's mistake and the Python kernel returns a syntax error.",
  "tool.guideline.8": "Library orientation — use polyrepl with the right library: numpy=arrays, scipy=algorithms, pandas=tables, scikit-learn=classical ML, torch=deep learning, tensorflow/keras=DL+serving, sympy=symbolic, numba=JIT, langgraph=agent graphs, matplotlib=figures. Before choosing, call helpers.libs.route('<task>') and read helpers.libs.guide('<name>'); the full reference is docs/LIBRARIES_REPORT.md. For tabular work prefer the helper packs (helpers.df, helpers.duck, helpers.stats) over raw library calls.",

  // Helpers preamble (RF-344)
  "helpers.preamble.python.intro": "Prefer helpers over raw Python stdlib -- they save tokens, enforce safety guards, and catch errors early.",
  "helpers.preamble.python.mapping": "open() -> fs.read_file | subprocess.run -> sh.run | print() -> fs.write_file | manual json.dumps -> json.encode",
  "helpers.preamble.js.intro": "Prefer the helpers over raw Node built-ins -- they save tokens, enforce guards, and fail early. JSREPL helpers are PRE-LOADED as `helpers` (also globalThis.helpers): call helpers.<pack>.<fn>() directly; no import is needed.",
  "helpers.preamble.js.mapping": "open() -> fs.read_file | child_process -> sh.run / shell.run | print() -> console.log | JSON.parse/stringify -> json.decode/encode | fetch -> web.get | pandas -> df / duck / arrow",
  "helpers.preamble.js.note": "Async helpers return promises -- await them (const res = await helpers.web.get({ url, timeout_ms })). Packs return either a raw value or a [value, error] tuple -- destructure it (const [text, err] = helpers.fs.read_file(p)). A single-parameter helper accepts both forms (helpers.csv.parse(text) and helpers.csv.parse({ text })). Discover with helpers.catalog(), helpers.list(), helpers.help('pack.fn') and helpers.search('kw'). Network and subprocess helpers take timeout_ms and max_bytes. Mid-turn sub-LLM calls: await llm_query(prompt) / await rlm_query(query, context).",
  "helpers.preamble.python.importNote": "helpers is PRE-LOADED in the kernel namespace as a global — use helpers.<pack>.<fn>() directly; NO import needed. `import helpers` is also safe and equivalent (the package exposes the same pack surface and discovery methods). Individual packs are also injected as direct globals (fs, sh, state, ...) so even bare fs.read_file(...) / state.set(...) works.",
  "helpers.preamble.lua.intro": "Prefer helpers over raw Lua stdlib -- they save tokens, enforce safety guards, and catch errors early.",
  "helpers.preamble.lua.mapping": "io.open -> fs.read_file | os.execute -> sh.run | io.write -> fs.write_file | manual concat -> json.encode",
  "helpers.preamble.shell.intro": "Prefer the bundled shell helpers over raw one-liners -- they add safety guards (polyrepl_safe_rm), logging (polyrepl_log) and option round-trips (polyrepl_shopt_dump/apply) without extra tokens.",
  "helpers.preamble.shell.mapping": "rm -rf -> polyrepl_safe_rm | echo debug -> polyrepl_log | shopt bookkeeping -> polyrepl_shopt_dump / polyrepl_shopt_apply | sub-LLM -> llm_query / rlm_query",
  "helpers.preamble.principles": `Apply design principles when choosing helpers:
  SOLID: SRP (one helper = one job), OCP (extend via composition, not mutation), LSP (helpers are predictable), DIP (depend on helpers, not raw stdlib), ISP (use only what you need).
  DRY: reuse helpers instead of rewriting logic; duplication breeds inconsistency and bugs.
  KISS: pick the simplest helper that fits -- clear logic over clever abstraction.
  YAGNI: do not invent wrappers for hypothetical needs; build only what the current task demands.
  SoC: helpers handle I/O and low-level logic; your script handles orchestration.
  Fail Fast: helpers validate inputs early and fail with clear errors -- never silently swallow failures.`,

  // Usage messages
  "usage.root": "usage: /polyrepl builtin|extension|lua|python|js|julia|lisp|shell [activate|on|deactivate|off] | unsafe | language [<id>] | goal <TEXT>|status|clear | libraries install|status",
  "usage.unknown": "usage: /polyrepl builtin|extension|lua|python|js|julia|lisp|shell|bash activate|on|deactivate|off | unsafe (alias: on=activate, off=deactivate; js alias: javascript; shell aliases: bash/sh; unsafe = one-shot destructive approval for the next shell turn)",
  "usage.language": "usage: /polyrepl language [<id>]",

// === feat_full_i18n_coverage_plan — Cycle 1 keys ===

// NOTICE_NO_LLM messages
"notice.noLlm.reflection": "[no-llm] reflection unavailable — synthetic",
"notice.clm.delegated": "CLM provider: pi-clm (delegated). polyrepl's CLM is disabled.",
  // RF-CLM-STD-09: /polyrepl clm annotations surface (baseline locale).
  "clm.annotations.help": "usage: /polyrepl clm annotations <action> [args]\n\nactions:\n  list                 list all annotations in the current session\n  show <id>            show one annotation in detail\n  create --block <b> --type <pin|continuity|archive> --title <t> [--body <text>]\n  resolve --id <id>    mark an annotation as resolved\n  archive --id <id>    mark an annotation as archived (kept for history)\n  clear                remove all annotations for the current session",
  "clm.annotations.usagePrefix": "usage: ",
  "clm.annotations.showUsage": "usage: show <id>",
  "clm.annotations.notFound": "annotation not found: {id}",
  "clm.annotations.createRequiresBlock": "create requires --block <b>",
  "clm.annotations.createRequiresType": "create requires --type in {types}",
  "clm.annotations.createRequiresTitle": "create requires --title <t>",
  "clm.annotations.created": "created {id} ({type}) on block {block}",
  "clm.annotations.resolveRequiresId": "resolve requires --id <id>",
  "clm.annotations.resolved": "resolved {id}",
  "clm.annotations.archiveRequiresId": "archive requires --id <id>",
  "clm.annotations.archived": "archived {id}",
  "clm.annotations.removed": "removed {n} annotation(s)",
  "notice.learning.on": "learning: on",
"notice.learning.off": "learning: off",
  // RF-SH-020: one-shot shell destructive-command approval.
  "notice.unsafe.armed": "[SHREPL] unsafe confirmation armed for the NEXT shell turn (one-shot) — destructive commands are allowed once, then the gate closes again.",
"notice.learning.invalid": "usage: /polyrepl learning on|off",
  "notice.reflection.on": "reflection: on",
  "notice.reflection.off": "reflection: off (no [REFLECTION] section)",
  "notice.reflection.invalid": "usage: /polyrepl reflection on|off",
  "menu.cmd.goal": "goal <TEXT> | status | clear",
  "menu.cmd.goal.detail": "Set or release the single ACTIVE GOAL that constrains every polyrepl execution.",
  "goal.set": "polyrepl goal: ACTIVE — {text}",
  "goal.status": "polyrepl goal: {text} | criteria: {criteria}",
  "goal.status_absent": "polyrepl goal: ABSENT — no active objective",
  "goal.clear": "polyrepl goal: cleared",
  "goal.invalid": "usage: /polyrepl goal <TEXT> | status | clear",
  "menu.cmd.strictFollow": "strict-follow on|off",
  "menu.cmd.strictFollow.detail": "Make the closing notice of [REFLECTION] and [RECOMMENDED_ACTIONS] mandatory instead of advisory.",
  "notice.strictFollow.on": "strict-follow: on (reflection + recommended_actions)",
  "notice.strictFollow.off": "strict-follow: off (advisory notices restored)",
  "notice.strictFollow.invalid": "usage: /polyrepl strict-follow [reflection|recommended_actions] on|off",
  "notice.strictFollow.learningRequired": "strict-follow: recommended_actions requires /polyrepl learning on — the unsupervised learner is off, so the recommendation notice stays advisory",
  "notice.strictFollow.onReflectionOnly": "strict-follow: reflection on — recommended_actions needs /polyrepl learning on, so the recommendation notice stays advisory",
  "notice.strictFollow.status": "strict-follow: reflection={reflection}, recommended_actions={recommended_actions}, effective recommended_actions={effective_recommended_actions}",
  "strict_follow.reflection.notice": "[notice] The analyses above are MANDATORY: before your next action, EXECUTE or MODIFY your original action or intention so that AT LEAST ONE of the findings above is satisfied. Leaving every finding unsatisfied is a violation.",
  "strict_follow.recommended_actions.notice": "[notice] The items above present strategies executed by the agent in previous actions similar to your current action. Adopting these strategies is OBLIGATORY! Before your next action, MODIFY your original action or intention so that AT LEAST ONE of the strategies adopted in the recommended items above is executed/implemented or ASSIMILATED, in the BEST WAY, into your action. Prioritize strategies with higher Overall Score. Treating them as optional is a violation.",
  "learning.degraded.reflectionOff": "reflection off - the learner corpus is frozen",
  "learning.degraded.budget": "narrative budget exceeded",
  "learning.degraded.situation": "situation degraded",
"notice.noLlm.context": "[no-llm] context unavailable — synthetic",

// Error notice inline labels (when analysis/context unavailable)
"notice.analysis.unavailable": "(analysis unavailable",
  // RF-IO-15: the typed degradation causes and the [REFLECTION] notices are
  // rendered in the active UI locale (the 2026-11-11 transcript published the
  // English sentence inside a pt-br [REFLEXÃO]).
  "degradation.cause.budget": "narrative deadline exceeded",
  "degradation.cause.reasoning-only": "the sub-LLM returned reasoning only",
  "degradation.cause.provider": "the sub-LLM failed",
  "degradation.cause.no-model": "no sub-LLM was available",
  "degradation.cause.cache-miss": "the cached reading was absent",
  // RF-3116 (D6): a deterministic body is a reading, not an error — the cause stays visible.
  "notice.reflection.analysis_unavailable": "(deterministic 5W2H reading — model reason: {cause})",
  "notice.reflection.verdict.reasoning_only": "reinforcement verdict not scored this turn — the sub-LLM returned reasoning only",
  "notice.reflection.verdict.budget": "reinforcement verdict not scored this turn — narrative deadline exceeded",
  "notice.reflection.verdict.failed": "reinforcement verdict not scored this turn — the sub-LLM failed",
  // RF-3116: the deterministic 5W2H questions (grounded in the script and its result).
  "reflection.det.what": "What does `{statement}` produce in this {status} turn ({durationMs} ms)?",
  "reflection.det.where": "Which of the paths {paths} does the result depend on?",
  "reflection.det.why": "Why did the turn fail with \"{error}\"?",
  "reflection.det.how": "How do the calls {calls} combine to reach the result?",
  "memory.saved": "saved:",
  "memory.recall": "recall:",
  "memory.degraded": "degraded: {notice}",
  "memory.query": "query: {q}",
  "memory.answer": "answer: {a}",
  "memory.workedOn": "Worked on: {goal}",
  "memory.result": ". Result: {line}",
  "memory.notice.curateUnavailable": "sub-LLM unavailable — memory named by fallback rule",
  "memory.notice.curateFailed": "memory curation failed: {err}",
  "memory.notice.malformedReply": "sub-LLM returned a malformed memory reply",
  "memory.notice.keyRejected": "sub-LLM key rejected ({reason})",
  "memory.notice.queryUnavailable": "sub-LLM unavailable — memory answered by term overlap",
  "memory.notice.queryFailed": "memory query failed: {err}",
  "memory.notice.malformedAnswer": "sub-LLM returned a malformed memory answer",
  "memory.answer.overlap": "closest stored memories by term overlap:",
  "memory.answer.noMatch": "no stored memory matches the question",
  "memory.answer.empty": "no stored memory exists yet",
  "reflection.no_sub_llm": "analysis: (no sub-LLM output)",
  "goal.objective": "Objective:",
  "goal.criteria": "Criteria:",
  "goal.rule": "Rule: every polyrepl execution must advance this goal.",
  "reflection.det.how_much": "Are {inputBytes} B of script and {outputBytes} B of output proportionate to the task?",
"notice.context.unavailable": "(context unavailable",

// Sub-LLM prompt directives (RF-IO-07/08)
"prompt.localeDirective.en": "Respond strictly in American English.",
"prompt.localeDirective.pt": "Responda estritamente em português brasileiro.",

// Locale-mismatch detector (RF-IO-10)
"locale.mismatchNotice": "[locale-mismatch] expected response language was not detected — please respond in the requested language.",

// Action line labels (RF-IO-11)
"action.script.lua": "lua script",
"action.script.python": "python script",
"action.ok": "ok",
"action.error": "error",
"action.ms": "ms",
"action.bytes": "bytes",


// [DUMP] body lines (RF-IO-18)
"dump.body.header": "[DUMP]",
"dump.body.errorHeader": "[DUMP][ERROR]",

// Prompt-evidence static headings (RF-IO-13)
"prompt.heading.rules": "RULES",
"prompt.heading.turnEvidence": "TURN EVIDENCE",
"prompt.heading.actionEvidence": "ACTION EVIDENCE",
"prompt.heading.script": "SCRIPT",
"prompt.heading.output": "OUTPUT",

// REFLECTION_NOTICE content (RF-IO-02, RF-IO-14)
"reflection.notice": "[notice] The previous questions are reflective guidance and clarifications. Answer or ignore them at your discretion, SPECIALLY when necessary to avoid regression or a real harm (e.g. a critical restriction violation, data loss, or a destructive action), and also when you are not so certain about what you are doing. Continue your task unless one of the questions surfaces a hard blocker.",
  "reflection.notice.en": "[notice] The previous questions are reflective guidance and clarifications. Answer or ignore them at your discretion, SPECIALLY when necessary to avoid regression or a real harm (e.g. a critical restriction violation, data loss, or a destructive action), and also when you are not so certain about what you are doing. Continue your task unless one of the questions surfaces a hard blocker.",
  "reflection.notice.pt": "[aviso] As perguntas anteriores são orientação reflexiva e esclarecimentos. Responda ou ignore-as a seu critério, ESPECIALMENTE quando necessário para evitar regressão ou um dano real (por exemplo, violação de restrição crítica, perda de dados ou ação destrutiva), e também quando não estiver tão certo sobre o que está fazendo. Continue sua tarefa a menos que uma das perguntas revele um bloqueio real.",

  // RF-IO-15: [REFLECTION] subsection markers — localized per active UI locale.
  // The en-us markers are identical to canonical English (the baseline locale).
  // The parser (normalize-reflection.ts + consume-reflection.ts) accepts both
  // these catalog forms AND a diacritic-insensitive alias for robustness against
  // sub-LLM output drift (e.g. [o que] vs [o que]).
  "subsection.marker.what": "what",
  "subsection.marker.who": "who",
  "subsection.marker.when": "when",
  "subsection.marker.where": "where",
  "subsection.marker.why": "why",
  "subsection.marker.how": "how",
  "subsection.marker.how_much": "how_much",
  "subsection.marker.simplify": "simplify",
  "subsection.marker.prohibition": "prohibition",
  "subsection.marker.reinforcement": "reinforcement",
  // RF-IO-15: locale-aware language directive for the [CONTEXT] sub-LLM prompts.
  // English value reproduces the previously hardcoded rule verbatim so existing
  // tests under /plain|simple|non-technical|user/i still match.
  "context.prompt.specific.languageDirective": "Plain American English, user-facing; no code blocks, no jargon dump.",
  "context.prompt.merge.languageDirective": "Plain American English, user-facing; no code blocks.",
  "menu.cmd.learning.knobs": "top-k <N> | min-samples <N> | mode knn|xmeans",
  "menu.cmd.learning.knobs.detail": "Parametrize the learner: recommendations surfaced (top-k) and the pair floor that activates them.",
  "menu.status.learningTopK": "Learner top-K",
  "menu.status.learningMinSamples": "Learner min-samples floor",
  "learning.topK.set": "polyrepl learning: top-k set to {n} (clamped to [1, 7]).",
  "learning.topK.invalid": "polyrepl learning: top-k must be an integer in [1, 7]; got '{raw}'.",
  "learning.minSamples.set": "polyrepl learning: min-samples set to {n} (clamped to [5, 500]).",
  "learning.weights.set": "polyrepl learning: Overall Score weights set to score {score}, throughput {throughput}, similarity {similarity}.",
  "learning.minSamples.invalid": "polyrepl learning: min-samples must be an integer in [5, 500]; got '{raw}'.",
  "learning.mode.set": "polyrepl learning: mode set to {mode} (xmeans = clustered default, knn = cluster-free cosine k-NN).",
  "env.section.SITUATION": "SITUATION",
  "env.section.RECOMMENDED_ACTIONS": "RECOMMENDED_ACTIONS",
  "learning.v3.counters": "universe: {actions} actions, {environments} environments, {pairs} pairs",
  "learning.v3.clusters": "environment clusters: {k} (k_max {kmax}{ms})",
  "learning.v3.topK": "top-K: {k}",
  "learning.v3.floor": "min samples: {current}/{required}",
  "learning.v3.degraded": "degraded: {reason}",
  "learning.v3.line": "{letter}) Score: {score}{fields} -> {text}",
  "learning.v3.lineThroughput": " | Throughput: {throughput}",
  "learning.v3.lineSimilarity": " | Similarity: {similarity}",
  "learning.v3.lineOverall": " | Overall Score: {overall}",
  // RF-2025: rendered when a payload line carries no narrative at all (legacy or degraded
  // read model). The item is still shown so the section never displays fewer than k items.
  "learning.v3.lineNoNarrative": "(no narrative recorded for this action)",
  "learning.recommendation.notice": "[notice] The items above are RECOMMENDATIONS, not obligations. Each item is an action observed in the past, in the format (past_environment | past_action) -> score, where past_environment is the situation in which that action proved adequate, past_action is the action itself, and score measures the perceived quality of that combination. Interpret at your discretion, ESPECIALLY when following a recommendation would cause regression or real harm (for example, a critical-restriction violation, data loss, or a destructive action), or when you are not certain about what you are doing. Continue your task unless a recommendation reveals a real blocker.",
  "learning.recommendation.framed": "{letter}) {past_context}",
  // RF-330-PANEL: interactive `/polyrepl` panel (parity with the `/clm` panel).
    // RF-SH-025: SHELL backend 6th REPL — i18n parity with menu.cmd.{julia,lisp}.
  "menu.cmd.shell": "shell activate|on | deactivate|off",
  "menu.cmd.shell.detail": "Toggle the POSIX shell REPL (SHREPL); JSREPL is the default. Persists in .agent/polyrepl-state.json.",
  "menu.cmd.unsafe": "unsafe",
  "menu.cmd.unsafe.detail": "Arm a ONE-SHOT approval for the next destructive shell turn (rm -rf, dd, mkfs, find -delete).",
  "tool.shellrepl.label": "Shell REPL",
  "tool.shellrepl.description": "Execute POSIX shell snippets; AGENT_STATE persists across turns (native .agent/snapshots/agent_state.sh + shared cross-REPL agent_state.json) with monotonic MARK_<turn>_<pid> sentinels (RF-SH-007/008, RF-XLANG-02).",
"panel.title": "polyrepl control panel",
  "panel.page.status": "Status",
  "panel.page.commands": "Commands",
  "panel.page.toggles": "Toggles",
  "panel.page.settings": "Settings",
  "panel.tab.status": "status",
  "panel.tab.commands": "commands",
  "panel.tab.toggles": "toggles",
  "panel.tab.settings": "settings",
  "panel.help.status": "\u2191\u2193 move \u00B7 1-4 or Tab pages \u00B7 q close",
  "panel.help.commands": "\u2191\u2193 scroll \u00B7 1-4 or Tab pages \u00B7 q close",
  "panel.help.toggles": "Enter toggle \u00B7 1-4 or Tab pages \u00B7 q close",
  "panel.help.settings": "\u2190\u2192 adjust \u00B7 Enter step \u00B7 1-4 or Tab pages \u00B7 q close",
  "panel.position": "lines {from}-{to}/{total}",
  "panel.knob.mode": "Ranking mode",
  "usage.panel": "usage: /polyrepl panel [status|commands|toggles|settings]",
  "usage.probe": "usage: /polyrepl probe narrative",
  "notice.probe.done": "probe: {cells} cells -> {file}\n{decision}",
  "notice.probe.noModel": "probe: no active model — the provider cannot be reached",
};

export type LocaleId = "en-us" | "pt-br";
export const LOCALES: ReadonlyArray<{ id: LocaleId; label: string }> = [
  { id: "en-us", label: "English (US)" },
  { id: "pt-br", label: "Português (Brasil)" },
];
export const DEFAULT_LOCALE: LocaleId = "en-us";
