// tests/unit/repl/memory-recall-once.test.ts
// RF-MEM-10: an AGENT_STATE memory index reaches [MEMORY]/[MEMÓRIA] at most ONCE per (session, GOAL)
// scope — the main agent already holds it, so re-recalling it every turn only pollutes the context.
// A different GOAL or a new session recalls it again (a fresh context must not miss relevant facts).
// Real fs (shared agent_state.json) + the real curator; only the sub-LLM reply is scripted.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { applyMemoryTurn, memoryScope, resetRecallLedgerForTests } from "../../../src/repl/memory-turn.js";
import { buildCuratorPrompt, renderMemorySection } from "../../../src/repl/memory-curator.js";
const roots = [];
afterAll(() => { for (const r of roots)
    rmSync(r, { recursive: true, force: true }); });
beforeEach(() => resetRecallLedgerForTests());
const mem = (summary, updated_at = "2026-11-19T00:00:00Z") => ({ __memory__: true, summary, updated_at, turns: 1 });
function project(state) {
    const root = mkdtempSync(join(tmpdir(), "polyrepl-recall-once-"));
    roots.push(root);
    mkdirSync(join(root, ".agent", "snapshots"), { recursive: true });
    writeFileSync(join(root, ".agent", "snapshots", "agent_state.json"), JSON.stringify(state));
    return root;
}
const shared = (root) => JSON.parse(readFileSync(join(root, ".agent", "snapshots", "agent_state.json"), "utf8"));
const STATE = {
    envelope_parser_fix: mem("Parser handles pt-br labels."),
    goal_hook_inference_decision: mem("Hook replaces the goal on every new request."),
};
const turn = { goal: "Fix the envelope parser accents", script: "fs.read('src/repl/envelope.ts')", output: "parsed 12 sections" };
const reply = (key, recall) => vi.fn(async () => JSON.stringify({ key, summary: "Turn fact " + key + ".", recall }));
const G1 = { text: "Fix the envelope parser accents", createdAt: "2026-11-19T10:00:00Z" };
const G2 = { text: "Ship the goal hook", createdAt: "2026-11-19T11:00:00Z" };
describe("RF-MEM-10: one recall per memory index per (session, GOAL)", () => {
    it("RF-MEM-10: a key recalled in turn 1 is not recalled again in turn 2 of the same goal and session", async () => {
        const root = project(STATE);
        const scope = memoryScope("s-1", G1);
        const a = await applyMemoryTurn(root, turn, reply("envelope_accent_label_finding", ["envelope_parser_fix"]), scope);
        expect(a.recall.map((r) => r.key)).toEqual(["envelope_parser_fix"]);
        const b = await applyMemoryTurn(root, turn, reply("envelope_accent_test_status", ["envelope_parser_fix"]), scope);
        expect(b.recall).toEqual([]);
        expect(renderMemorySection(b)).not.toContain("envelope_parser_fix");
    });
    it("RF-MEM-10: a DIFFERENT goal in the same session recalls the same key again", async () => {
        const root = project(STATE);
        await applyMemoryTurn(root, turn, reply("envelope_accent_label_finding", ["envelope_parser_fix"]), memoryScope("s-1", G1));
        const b = await applyMemoryTurn(root, turn, reply("goal_hook_ship_status", ["envelope_parser_fix"]), memoryScope("s-1", G2));
        expect(b.recall.map((r) => r.key)).toEqual(["envelope_parser_fix"]);
    });
    it("RF-MEM-10: a NEW session with the same goal recalls the same key again", async () => {
        const root = project(STATE);
        await applyMemoryTurn(root, turn, reply("envelope_accent_label_finding", ["envelope_parser_fix"]), memoryScope("s-1", G1));
        const b = await applyMemoryTurn(root, turn, reply("envelope_accent_label_finding", ["envelope_parser_fix"]), memoryScope("s-2", G1));
        expect(b.recall.map((r) => r.key)).toEqual(["envelope_parser_fix"]);
    });
    it("RF-MEM-10: the same goal text set again later (new goal instance) is a new scope", () => {
        expect(memoryScope("s-1", G1)).not.toBe(memoryScope("s-1", { ...G1, createdAt: "2026-11-19T12:00:00Z" }));
        expect(memoryScope("s-1", G1)).toBe(memoryScope("s-1", { ...G1 }));
        expect(memoryScope("s-1", null)).not.toBe(memoryScope("s-1", G1));
    });
    it("RF-MEM-10: a known key frees its slot — the other recalled keys still come through", async () => {
        const root = project(STATE);
        const scope = memoryScope("s-1", G1);
        await applyMemoryTurn(root, turn, reply("envelope_accent_label_finding", ["envelope_parser_fix"]), scope);
        const b = await applyMemoryTurn(root, turn, reply("envelope_accent_test_status", ["envelope_parser_fix", "goal_hook_inference_decision"]), scope);
        expect(b.recall.map((r) => r.key)).toEqual(["goal_hook_inference_decision"]);
    });
    it("RF-MEM-10: the memory SAVED (shown) in turn 1 is already known and never recalled later in the scope", async () => {
        const root = project(STATE);
        const scope = memoryScope("s-1", G1);
        const a = await applyMemoryTurn(root, turn, reply("envelope_accent_label_finding", []), scope);
        expect(a.saved?.key).toBe("envelope_accent_label_finding");
        const b = await applyMemoryTurn(root, turn, reply("envelope_accent_test_status", ["envelope_accent_label_finding"]), scope);
        expect(b.recall).toEqual([]);
    });
    it("RF-MEM-10: a known key can still be UPDATED in place (catalog unchanged for naming)", async () => {
        const root = project(STATE);
        const scope = memoryScope("s-1", G1);
        await applyMemoryTurn(root, turn, reply("envelope_accent_label_finding", ["envelope_parser_fix"]), scope);
        const b = await applyMemoryTurn(root, turn, reply("envelope_parser_fix", []), scope);
        expect(b.saved?.key).toBe("envelope_parser_fix");
        expect(shared(root).envelope_parser_fix.turns).toBe(2);
    });
    it("RF-MEM-10: the deterministic fallback (no sub-LLM) honors the same once-per-scope rule", async () => {
        const root = project({ envelope_render_order_note: mem("envelope parser renders sections in order") });
        const scope = memoryScope("s-1", G1);
        const a = await applyMemoryTurn(root, turn, undefined, scope);
        expect(a.recall.map((r) => r.key)).toContain("envelope_render_order_note");
        const b = await applyMemoryTurn(root, turn, undefined, scope);
        expect(b.recall.map((r) => r.key)).not.toContain("envelope_render_order_note");
    });
    it("RF-MEM-10: without a scope (direct callers) recall is never suppressed", async () => {
        const root = project(STATE);
        await applyMemoryTurn(root, turn, reply("envelope_accent_label_finding", ["envelope_parser_fix"]));
        const b = await applyMemoryTurn(root, turn, reply("envelope_accent_test_status", ["envelope_parser_fix"]));
        expect(b.recall.map((r) => r.key)).toEqual(["envelope_parser_fix"]);
    });
    it("RF-MEM-10 (RNF memory bound): the ledger forgets the oldest scope beyond 64 — it recalls again, never grows unbounded", async () => {
        const root = project(STATE);
        const first = memoryScope("s-0", G1);
        await applyMemoryTurn(root, turn, reply("envelope_accent_label_finding", ["envelope_parser_fix"]), first);
        for (let i = 1; i <= 64; i++)
            await applyMemoryTurn(root, turn, reply("envelope_accent_label_finding", []), memoryScope("s-" + i, G1));
        const again = await applyMemoryTurn(root, turn, reply("envelope_accent_label_finding", ["envelope_parser_fix"]), first);
        expect(again.recall.map((r) => r.key)).toEqual(["envelope_parser_fix"]);
    });
});
describe("RF-MEM-10: the curator prompt steers the sub-LLM away from known keys", () => {
    it("RF-MEM-10: known keys are listed as never-recall while the catalog still carries them for reuse", () => {
        const prompt = buildCuratorPrompt({ ...turn, known: new Set(["envelope_parser_fix"]), catalog: [{ key: "envelope_parser_fix", summary: "S.", updated_at: "t" }] });
        expect(prompt).toMatch(/ALREADY KNOWN.*never.*RECALL.*envelope_parser_fix/i);
        expect(prompt).toContain("- envelope_parser_fix: S.");
    });
    it("RF-MEM-10: with nothing known the prompt carries no known-keys line", () => {
        expect(buildCuratorPrompt({ ...turn, catalog: [] })).not.toMatch(/ALREADY KNOWN/);
    });
});
