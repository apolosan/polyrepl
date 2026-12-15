// tests/integration/memory-turn-shared.test.ts
// RF-MEM-08: the host-side memory turn writes the curated memory into the
// canonical cross-REPL map, so EVERY REPL reads it on its next turn, and a
// memory written from any REPL is recalled for the main agent. Real fs + real
// interpreters; only the sub-LLM reply is scripted (external provider).
import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { applyMemoryTurn } from "../../src/repl/memory-turn.js";
import { jsreplTool, killAllJsReplForTests } from "../../src/tools/jsrepl.js";
import { luareplTool, resetSessionsForTests as resetLua } from "../../src/tools/luarepl.js";
import { insertSectionBeforeEnd, insertGoalSection } from "../../src/repl/envelope.js";
const root = mkdtempSync(join(tmpdir(), "polyrepl-memory-turn-"));
const shared = () => JSON.parse(readFileSync(join(root, ".agent", "snapshots", "agent_state.json"), "utf8"));
const text = (r) => r.content.find((c) => c.type === "text")?.text ?? "";
let n = 0;
afterAll(async () => {
    killAllJsReplForTests();
    await resetLua();
    rmSync(root, { recursive: true, force: true });
});
// @slow: real Node + Lua interpreters.
describe("RF-MEM-08: curated memories live in the shared AGENT_STATE", () => {
    it("RF-MEM-08: a saved memory is readable from JS and Lua on their next turn", async () => {
        await jsreplTool.execute(`m-${n++}`, { code: "AGENT_STATE.user_note = 'keep me'" }, undefined, undefined, { cwd: root });
        const q = vi.fn(async () => JSON.stringify({ key: "envelope_parser_fix", summary: "Parser handles pt-br labels.", recall: [] }));
        const c = await applyMemoryTurn(root, { goal: "Fix parser", script: "x", output: "ok" }, q);
        expect(c.saved?.key).toBe("envelope_parser_fix");
        expect(shared().envelope_parser_fix.summary).toBe("Parser handles pt-br labels.");
        expect(shared().user_note).toBe("keep me");
        const js = await jsreplTool.execute(`m-${n++}`, { code: "console.log('js=' + AGENT_STATE.envelope_parser_fix.summary)" }, undefined, undefined, { cwd: root });
        expect(text(js)).toContain("js=Parser handles pt-br labels.");
        const lua = await luareplTool.execute(`m-${n++}`, { code: "print('lua=' .. AGENT_STATE.envelope_parser_fix.summary)" }, undefined, undefined, { cwd: root });
        expect(text(lua)).toContain("lua=Parser handles pt-br labels.");
    }, 180_000);
    it("RF-MEM-06/08: a memory written from a REPL is recalled for the main agent", async () => {
        await luareplTool.execute(`m-${n++}`, {
            code: `AGENT_STATE.goal_hook_replace_decision = { __memory__ = true, summary = "Each new request replaces the goal.", updated_at = "2026-11-19T09:00:00Z", turns = 1 }`,
        }, undefined, undefined, { cwd: root });
        const q = vi.fn(async (prompt) => {
            expect(prompt).toContain("goal_hook_replace_decision");
            return JSON.stringify({ key: "goal_hook_steering_finding", summary: "Steering never reaches before_agent_start.", recall: ["goal_hook_replace_decision"] });
        });
        const c = await applyMemoryTurn(root, { goal: "Goal per request", script: "y", output: "ok" }, q);
        expect(c.recall).toEqual([{ key: "goal_hook_replace_decision", summary: "Each new request replaces the goal." }]);
    }, 180_000);
    it("RF-MEM-08: an unwritable map degrades with a notice, never throws", async () => {
        const c = await applyMemoryTurn(join(root, "\u0000bad"), { goal: "Fix parser", script: "x", output: "ok" }, undefined);
        expect(c.degraded).toBeTruthy();
    });
});
describe("RF-MEM-06: [MEMORY] renders as a standard section before [GOAL] and [END]", () => {
    it("RF-MEM-06: order is ... OUTPUT, MEMORY, GOAL, END", () => {
        const env = "## [OUTPUT]\n```text\nok\n```\n\n## [END]";
        const out = insertGoalSection(insertSectionBeforeEnd(env, "MEMORY", "saved a_b_fix: S."), "Objective: x");
        const idx = ["## [OUTPUT]", "## [MEMORY]\n```text\nsaved a_b_fix: S.\n```", "## [GOAL]", "## [END]"].map((h) => out.indexOf(h));
        expect(idx.every((i) => i >= 0)).toBe(true);
        expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    });
});
