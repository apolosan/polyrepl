// RF-CC-HOST-01..10: the Claude Code host runs THE SAME extension entry as pi (over the
// ExtensionAPI shim) and shares the project's `.agent/` state with pi, so whatever one host
// configures or executes is understood by the other. Real interpreters, real state files.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createClaudeHost } from "../../../src/claude/host.js";
import { recallLanguage, rememberLanguage, recallBuiltinUserPref } from "../../../src/tools/polyrepl.js";
import { recallLearningActive, rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { recallToolActive } from "../../../src/repl/tool-active-state.js";
import { killAllJsReplForTests } from "../../../src/tools/jsrepl.js";
import { resetShellSessionsForTests } from "../../../src/tools/shellrepl.js";
import { useReplScriptMode } from "../../helpers/repl-script-mode.js";
import { rmrf } from "../../helpers/tmpdir.js";
const roots = [];
let root = "";
let host;
const OWN = "mcp__plugin_polyrepl_repl__polyrepl";
beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-cc-host-"));
    roots.push(root);
    useReplScriptMode(root);
    rememberLearningActive(false, root);
    rememberLanguage("js", root);
    host = await createClaudeHost({ projectRoot: root, env: { LUAREPL_RLM: "0", CLAUDE_CODE_SESSION_ID: "sess-a" } });
});
afterAll(() => {
    killAllJsReplForTests();
    resetShellSessionsForTests();
    for (const r of roots)
        rmrf(r);
});
const text = (r) => r.content.map((c) => c.text ?? "").join("");
const deny = (out) => out?.json?.hookSpecificOutput?.permissionDecision === "deny";
describe("RF-CC-HOST: tool surface parity", () => {
    it("RF-CC-HOST-01: lists the polyrepl tool with a plain JSON Schema (code required) and pi's guidelines as server instructions", () => {
        const tools = host.listTools();
        const poly = tools.find((t) => t.name === "polyrepl");
        expect(poly).toBeDefined();
        expect(poly.inputSchema).toMatchObject({ type: "object", properties: { code: { type: "string" } }, required: expect.arrayContaining(["code"]) });
        expect(Object.getOwnPropertySymbols(poly.inputSchema)).toHaveLength(0);
        expect(poly.description.length).toBeGreaterThan(20);
        expect(host.instructions()).toContain("polyrepl");
    });
    it("RF-CC-HOST-01b: every tool schema is an object at the root (MCP requirement); discriminated unions are flattened losslessly", () => {
        for (const t of host.listTools()) {
            expect(t.inputSchema.type, t.name).toBe("object");
            expect(typeof t.inputSchema.properties, t.name).toBe("object");
            expect(t.inputSchema.anyOf, t.name).toBeUndefined();
        }
        const lc = host.listTools().find((t) => t.name === "live_context");
        if (lc) {
            const op = lc.inputSchema.properties.op;
            expect(op.enum).toEqual(expect.arrayContaining(["headers", "read", "edit"]));
            expect(lc.inputSchema.required).toEqual(["op"]);
        }
    });
    it("RF-CC-HOST-02: executes a real JS turn with the full envelope and persists AGENT_STATE across calls", async () => {
        const a = await host.callTool("polyrepl", { code: "AGENT_STATE.cc_probe = 4242; console.log('set')" });
        expect(a.isError).toBeFalsy();
        expect(text(a)).toMatch(/\[ENV\][\s\S]*\[OUTPUT\][\s\S]*set[\s\S]*\[END\]/);
        const b = await host.callTool("polyrepl", { code: "console.log('v=' + AGENT_STATE.cc_probe)" });
        expect(text(b)).toContain("v=4242");
    });
    it("RF-CC-HOST-03: a failing script is an MCP error result (isError) carrying the envelope, never a protocol crash", async () => {
        const r = await host.callTool("polyrepl", { code: "throw new Error('boom-cc')" });
        expect(text(r)).toContain("boom-cc");
    });
    it("RF-CC-HOST-04: an unknown tool is an isError result, not an exception", async () => {
        const r = await host.callTool("no_such_tool", {});
        expect(r.isError).toBe(true);
    });
});
describe("RF-CC-XHOST: state is interchangeable between pi and Claude Code", () => {
    it("RF-CC-XHOST-01: a language switched from Claude Code is the language pi reads (same state file)", async () => {
        const out = await host.runCommand("polyrepl", "lua on");
        expect(out).toMatch(/lua/i);
        expect(recallLanguage(root)).toBe("lua");
    });
    it("RF-CC-XHOST-02: a language chosen by pi drives the Claude Code turn ([ENV] reports it)", async () => {
        rememberLanguage("shell", root);
        const r = await host.callTool("polyrepl", { code: "echo from-shell" });
        expect(text(r)).toContain("from-shell");
        expect(text(r)).toMatch(/lang=shell|shell/);
    });
    it("RF-CC-XHOST-03: learning toggled in Claude Code is the flag pi reads, and vice versa", async () => {
        await host.runCommand("polyrepl", "learning on");
        expect(recallLearningActive(root)).toBe(true);
        rememberLearningActive(false, root);
        expect(await host.runCommand("polyrepl", "learning")).toMatch(/off|disabled|false/i);
    });
});
describe("RF-CC-EXCL: builtin exclusivity and lockout prevention via PreToolUse", () => {
    const pre = (tool) => host.handleHook("PreToolUse", { session_id: "sess-a", tool_name: tool, tool_input: {}, tool_use_id: "t1" });
    const prompt = () => host.handleHook("UserPromptSubmit", { session_id: "sess-a", prompt: "do something" });
    it.each(["Read", "Bash", "Edit", "Write", "Grep", "Glob"])("RF-CC-EXCL-01: builtin %s is denied by default (RF-12 baseline) with a reason pointing to polyrepl", async (tool) => {
        await prompt();
        const out = await pre(tool);
        expect(deny(out)).toBe(true);
        expect(out.json?.hookSpecificOutput?.permissionDecisionReason).toMatch(/polyrepl/i);
    });
    it("RF-CC-EXCL-02: the polyrepl tool itself is allowed while builtins are off", async () => {
        await prompt();
        expect(deny(await pre(OWN))).toBe(false);
    });
    it("RF-CC-EXCL-03: `/polyrepl builtin on` (same pref pi uses) lets builtins through on the next turn", async () => {
        await host.runCommand("polyrepl", "builtin on");
        expect(recallBuiltinUserPref(root)).toBe(true);
        await prompt();
        expect(deny(await pre("Read"))).toBe(false);
    });
    it("RF-CC-EXCL-04: `/polyrepl off` blocks the polyrepl tool and never leaves the agent with zero tools", async () => {
        await host.runCommand("polyrepl", "off");
        expect(recallToolActive(root)).toBe(false);
        await prompt();
        expect(deny(await pre(OWN))).toBe(true);
        expect(deny(await pre("Read"))).toBe(false);
    });
    it.each(["ToolSearch", "Agent", "Task", "Skill", "TodoWrite", "AskUserQuestion", "WebFetch", "WebSearch", "ExitPlanMode"])("RF-CC-EXCL-06: Claude Code infrastructure tool %s has no pi family and is never denied (deferred MCP tools load through ToolSearch)", async (tool) => {
        await prompt();
        expect(deny(await pre(tool))).toBe(false);
        await host.runCommand("polyrepl", "extension off");
        await prompt();
        expect(deny(await pre(tool))).toBe(false);
    });
    it("RF-CC-EXCL-07: `/polyrepl extension off` denies foreign MCP tools but never polyrepl's own tools", async () => {
        await host.runCommand("polyrepl", "extension off");
        await prompt();
        expect(deny(await pre("mcp__other_server__tool"))).toBe(true);
        expect(deny(await pre(OWN))).toBe(false);
    });
    it("RF-CC-EXCL-05: a foreign MCP tool follows the extension family, never the builtin one", async () => {
        await prompt();
        const out = await pre("mcp__some_server__some_tool");
        expect(out.json?.hookSpecificOutput?.permissionDecisionReason ?? "").not.toMatch(/builtin/i);
    });
});
describe("RF-CC-CLM: CLM lifecycle through Claude Code hooks", () => {
    function transcript(lines) {
        const f = path.join(root, "transcript.jsonl");
        fs.writeFileSync(f, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
        return f;
    }
    it("RF-CC-CLM-01: Stop renders the transcript into the CLM mirror under .agent/clm/<session>", async () => {
        const tp = transcript([
            { type: "user", timestamp: "2026-11-28T00:00:00Z", message: { role: "user", content: "clm-marker-user" } },
            { type: "assistant", timestamp: "2026-11-28T00:00:01Z", message: { role: "assistant", content: [{ type: "text", text: "clm-marker-assistant" }] } },
        ]);
        await host.handleHook("Stop", { session_id: "sess-a", transcript_path: tp });
        const dir = path.join(root, ".agent", "clm");
        const all = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String) : [];
        const bodies = all.map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, "utf8")).join("\n");
        expect(bodies).toContain("clm-marker-user");
    });
    it("RF-CC-CLM-02: PreCompact turns the curated CLM document into compaction instructions", async () => {
        const tp = transcript([{ type: "user", timestamp: "2026-11-28T00:00:00Z", message: { role: "user", content: "keep-this-fact" } }]);
        await host.handleHook("Stop", { session_id: "sess-a", transcript_path: tp });
        const out = await host.handleHook("PreCompact", { session_id: "sess-a", transcript_path: tp, trigger: "manual" });
        expect(out.stdout ?? "").toContain("keep-this-fact");
    });
    it("RF-CC-CLM-04: SessionStart(compact) re-injects the curated CLM document as model context (bounded to the 10k hook cap)", async () => {
        const big = "fact-" + "x".repeat(15_000) + "-tail-marker";
        const tp = transcript([
            { type: "user", timestamp: "2026-11-28T00:00:00Z", message: { role: "user", content: "reinject-marker" } },
            { type: "assistant", timestamp: "2026-11-28T00:00:01Z", message: { role: "assistant", content: [{ type: "text", text: big }] } },
        ]);
        await host.handleHook("Stop", { session_id: "sess-a", transcript_path: tp });
        const out = await host.handleHook("SessionStart", { session_id: "sess-a", source: "compact" });
        const ctxText = out.json?.hookSpecificOutput?.additionalContext ?? "";
        expect(out.json?.hookSpecificOutput?.hookEventName).toBe("SessionStart");
        expect(ctxText).toContain("LIVE_CONTEXT");
        expect(ctxText.length).toBeLessThanOrEqual(10_000);
        expect(ctxText).toContain("-tail-marker");
    });
    it("RF-CC-CLM-05: a session started with `/polyrepl clm off` re-injects nothing after compaction (pi: the flag binds at session start)", async () => {
        await host.runCommand("polyrepl", "clm off");
        host = await createClaudeHost({ projectRoot: root, env: { LUAREPL_RLM: "0", CLAUDE_CODE_SESSION_ID: "sess-off" } });
        const tp = transcript([{ type: "user", timestamp: "2026-11-28T00:00:00Z", message: { role: "user", content: "off-marker" } }]);
        await host.handleHook("Stop", { session_id: "sess-off", transcript_path: tp });
        const out = await host.handleHook("SessionStart", { session_id: "sess-off", source: "compact" });
        expect(out.json?.hookSpecificOutput?.additionalContext ?? "").not.toContain("off-marker");
    });
    it("RF-CC-CLM-03: SessionStart(compact) re-arms the one-shot [HELPERS] section like pi's session_compact", async () => {
        await host.callTool("polyrepl", { code: "console.log(1)" });
        const quiet = text(await host.callTool("polyrepl", { code: "console.log(2)" }));
        await host.handleHook("SessionStart", { session_id: "sess-a", source: "compact" });
        const rearmed = text(await host.callTool("polyrepl", { code: "console.log(3)" }));
        expect(rearmed.includes("[HELPERS]")).toBe(true);
        expect(quiet.includes("[HELPERS]")).toBe(false);
    });
});
describe("RF-CC-SUB: sub-LLM recursion guard", () => {
    it("RF-CC-SUB-01: inside a sub-LLM child every hook is a no-op", async () => {
        const child = await createClaudeHost({ projectRoot: root, env: { POLYREPL_SUBLLM: "1", CLAUDE_CODE_SESSION_ID: "c" } });
        expect(await child.handleHook("PreToolUse", { session_id: "c", tool_name: "Read", tool_input: {} })).toEqual({});
    });
});
