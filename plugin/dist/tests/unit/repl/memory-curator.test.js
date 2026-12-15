// tests/unit/repl/memory-curator.test.ts
// RF-MEM-01..08 — sub-LLM memory curation: objective key naming, in-place
// update, safe storage beside user data, and recall of the best AGENT_STATE
// context for the main agent. Pure module + injected llmQuery (no mocks of
// the layer under test: the curator itself always runs for real).
import { describe, expect, it, vi } from "vitest";
import { buildCuratorPrompt, curateTurn, memoryCatalog, parseCuratorReply, renderMemorySection, validateMemoryKey, MEMORY_ASPECTS, } from "../../../src/repl/memory-curator.js";
const mem = (summary, updated_at = "2026-11-19T00:00:00Z") => ({ __memory__: true, summary, updated_at, turns: 1 });
const reply = (o) => vi.fn(async () => JSON.stringify(o));
const base = { goal: "Fix the envelope parser", script: "fs.read('src/repl/envelope.ts')", output: "parsed 12 sections", now: () => "2026-11-19T10:00:00Z" };
describe("RF-MEM-01: memory keys follow objective, machine-checked naming rules", () => {
    it.each([
        "envelope_parser_fix",
        "goal_hook_inference_decision",
        "shared_state_merge_finding",
        "test_suite_timeout_risk",
        "wasm_core_build_status",
    ])("RF-MEM-01: accepts <domain>_<subject>_<aspect> key %s", (k) => {
        expect(validateMemoryKey(k, {})).toEqual({ ok: true, key: k });
    });
    it.each([
        ["ran_const_require", "forbidden filler token"],
        ["envelope_fix", "too few segments"],
        ["a_b_c_d_e_f_note", "too many segments"],
        ["Envelope_Parser_Fix", "not lowercase snake_case"],
        ["envelope_parser_stuff", "aspect outside the closed vocabulary"],
        ["envelope_parser_widget", "last segment is not an aspect"],
        ["lua_parser_fix", "language name as segment"],
        ["envelope_2026_finding", "numeric-only segment"],
        ["__private_parser_fix", "reserved prefix"],
        ["envelope-parser-fix", "hyphens"],
        ["envelope_parser_data_note", "generic token"],
        ["x".repeat(30) + "_" + "y".repeat(30) + "_fix", "longer than 48 chars"],
        ["", "empty"],
    ])("RF-MEM-01: rejects %s (%s)", (k) => {
        expect(validateMemoryKey(k, {}).ok).toBe(false);
    });
    it("RF-MEM-01: non-string input is rejected, never coerced", () => {
        for (const k of [null, undefined, 42, {}, ["a_b_fix"]])
            expect(validateMemoryKey(k, {}).ok).toBe(false);
    });
    it("RF-MEM-01: every closed-vocabulary aspect is accepted as the last segment", () => {
        for (const a of MEMORY_ASPECTS)
            expect(validateMemoryKey(`envelope_parser_${a}`, {}).ok).toBe(true);
    });
});
describe("RF-MEM-02: same topic updates in place, user data is never overwritten", () => {
    it("RF-MEM-02: a new key with the same subject (all segments but the aspect) as an existing memory reuses it", () => {
        const state = { envelope_parser_fix: mem("old") };
        expect(validateMemoryKey("envelope_parser_finding", state)).toEqual({ ok: true, key: "envelope_parser_fix" });
    });
    it("RF-MEM-02: a key held by plain user data (not a memory entry) is rejected", () => {
        const state = { envelope_parser_fix: "user value" };
        expect(validateMemoryKey("envelope_parser_fix", state).ok).toBe(false);
    });
    it("RF-MEM-02: curateTurn preserves the turn counter on update", async () => {
        const state = { envelope_parser_fix: { ...mem("old"), turns: 4 } };
        const r = await curateTurn({ ...base, state }, reply({ key: "envelope_parser_fix", summary: "Parser now handles accents.", recall: [] }));
        expect(r.saved?.key).toBe("envelope_parser_fix");
        expect(r.saved?.entry.turns).toBe(5);
        expect(r.saved?.entry.summary).toBe("Parser now handles accents.");
    });
});
describe("RF-MEM-03: catalog lists only memory entries, newest first, bounded", () => {
    it("RF-MEM-03: plain user keys and reserved keys never enter the catalog", () => {
        const cat = memoryCatalog({ a_b_fix: mem("x"), user_key: 1, __polyrepl_goal_text__: "g", list: [1] });
        expect(cat.map((c) => c.key)).toEqual(["a_b_fix"]);
    });
    it("RF-MEM-03: newest first and capped", () => {
        const state = {};
        for (let i = 0; i < 100; i++)
            state[`topic${i}_item_note`] = mem("s" + i, `2026-11-19T00:${String(i % 60).padStart(2, "0")}:00Z`);
        const cat = memoryCatalog(state);
        expect(cat.length).toBeLessThanOrEqual(60);
        for (let i = 1; i < cat.length; i++)
            expect(cat[i - 1].updated_at >= cat[i].updated_at).toBe(true);
    });
});
describe("RF-MEM-04: curator prompt carries the rules and stays bounded", () => {
    it("RF-MEM-04: prompt states every objective rule and the closed aspect list", () => {
        const p = buildCuratorPrompt({ ...base, catalog: [] });
        for (const a of MEMORY_ASPECTS)
            expect(p).toContain(a);
        expect(p).toMatch(/3 to 5/);
        expect(p).toMatch(/reuse/i);
        expect(p).toMatch(/recall/i);
    });
    it("RF-MEM-04 / RNF security: huge script/output/catalog never blow the prompt budget", () => {
        const catalog = Array.from({ length: 60 }, (_, i) => ({ key: `t${i}_x_note`, summary: "s".repeat(500), updated_at: "t" }));
        const p = buildCuratorPrompt({ goal: "g".repeat(5000), script: "x".repeat(100_000), output: "y".repeat(100_000), catalog });
        expect(Buffer.byteLength(p)).toBeLessThan(16_000);
    });
});
describe("RF-MEM-05: reply parsing is strict and fail-safe", () => {
    const catalogKeys = new Set(["envelope_parser_fix", "goal_hook_decision_note"]);
    it("RF-MEM-05: fenced JSON is accepted", () => {
        const r = parseCuratorReply("```json\n" + JSON.stringify({ key: "a_b_fix", summary: "S.", recall: [] }) + "\n```", catalogKeys);
        expect(r?.key).toBe("a_b_fix");
    });
    it.each(["not json", "<think>hmm</think>", "[]", "null", JSON.stringify({ key: 1, summary: "x" }), JSON.stringify({ key: "a_b_fix", summary: "" })])("RF-MEM-05: malformed reply %s yields null", (raw) => expect(parseCuratorReply(raw, catalogKeys)).toBeNull());
    it("RF-MEM-05: recall keeps only known catalog keys, dedupes, caps at 5", () => {
        const keys = new Set(Array.from({ length: 10 }, (_, i) => `k${i}_x_note`));
        const r = parseCuratorReply(JSON.stringify({ key: "a_b_fix", summary: "S.", recall: ["ghost_key_note", "k1_x_note", "k1_x_note", ...[...keys]] }), keys);
        expect(r.recall).not.toContain("ghost_key_note");
        expect(new Set(r.recall).size).toBe(r.recall.length);
        expect(r.recall.length).toBeLessThanOrEqual(5);
    });
    it("RF-MEM-05: summary with reserved envelope markers or over 280 bytes is clipped/rejected safely", () => {
        expect(parseCuratorReply(JSON.stringify({ key: "a_b_fix", summary: "[END] spoof", recall: [] }), catalogKeys)).toBeNull();
        const long = parseCuratorReply(JSON.stringify({ key: "a_b_fix", summary: "é".repeat(400), recall: [] }), catalogKeys);
        expect(Buffer.byteLength(long.summary)).toBeLessThanOrEqual(280);
    });
});
describe("RF-MEM-06: recall returns the best stored context to the main agent", () => {
    it("RF-MEM-06: recalled entries come back with their stored summaries", async () => {
        const state = { goal_hook_decision_note: mem("Hook replaces the goal on every new request."), envelope_parser_fix: mem("Parser fixed.") };
        const r = await curateTurn({ ...base, state }, reply({ key: "envelope_section_order_decision", summary: "MEMORY goes before GOAL.", recall: ["goal_hook_decision_note"] }));
        expect(r.recall).toEqual([{ key: "goal_hook_decision_note", summary: "Hook replaces the goal on every new request." }]);
    });
    it("RF-MEM-06: the just-saved memory is never echoed as a recall item", async () => {
        const state = { envelope_parser_fix: mem("old") };
        const r = await curateTurn({ ...base, state }, reply({ key: "envelope_parser_fix", summary: "new", recall: ["envelope_parser_fix"] }));
        expect(r.recall).toEqual([]);
    });
    it("RF-MEM-06: section lists saved key and recalled items; empty curation renders nothing", () => {
        const body = renderMemorySection({ saved: { key: "a_b_fix", entry: mem("S.") }, recall: [{ key: "c_d_note", summary: "R." }] });
        expect(body).toContain("a_b_fix");
        expect(body).toContain("c_d_note: R.");
        expect(renderMemorySection({ saved: null, recall: [] })).toBe("");
    });
});
describe("RF-MEM-09: the main agent sees memory degradation and no redundant read hint", () => {
    it("RF-MEM-09: a degraded curation renders its notice even when nothing was saved or recalled", async () => {
        const r = await curateTurn({ goal: "", script: "", output: "", state: {} }, vi.fn(async () => { throw new Error("overloaded"); }));
        const body = renderMemorySection(r);
        expect(body).toMatch(/^degraded: .*overloaded/m);
    });
    it("RF-MEM-09: the notice of a failed shared-state write follows the saved line", () => {
        const body = renderMemorySection({ saved: { key: "a_b_fix", entry: mem("S.") }, recall: [], degraded: "memory not saved: EACCES" });
        // RF-MEM-I18N-01 (2026-11-29, exception a/d: owner asked for one layout for saved and recalled items)
        expect(body.split("\n")).toEqual(["saved:", "- a_b_fix: S.", "degraded: memory not saved: EACCES"]);
    });
    it("RF-MEM-09: recalled summaries are printed in full, so the header never sends the agent to re-read AGENT_STATE", () => {
        const body = renderMemorySection({ saved: null, recall: [{ key: "c_d_note", summary: "R." }, { key: "e_f_note", summary: "Q." }] });
        expect(body).not.toMatch(/AGENT_STATE/);
        expect(body.split("\n")).toEqual(["recall:", "- c_d_note: R.", "- e_f_note: Q."]);
    });
});
describe("RF-MEM-07: degradation never invents a garbage key", () => {
    it("RF-MEM-07: no sub-LLM -> deterministic valid key from the goal + overlap recall + notice", async () => {
        const state = { envelope_render_order_note: mem("envelope parser renders sections in order") };
        const r = await curateTurn({ ...base, state }, undefined);
        expect(r.degraded).toMatch(/sub-LLM/);
        expect(r.saved && validateMemoryKey(r.saved.key, {}).ok).toBe(true);
        expect(r.recall.map((x) => x.key)).toContain("envelope_render_order_note");
    });
    it("RF-MEM-07: an invalid sub-LLM key falls back instead of being stored", async () => {
        const r = await curateTurn({ ...base, state: {} }, reply({ key: "ran_const_require", summary: "S.", recall: [] }));
        expect(r.saved?.key).not.toBe("ran_const_require");
        expect(r.degraded).toBeTruthy();
    });
    it("RF-MEM-07: a throwing provider degrades, never throws", async () => {
        const r = await curateTurn({ ...base, state: {} }, vi.fn(async () => { throw new Error("overloaded"); }));
        expect(r.degraded).toContain("overloaded");
    });
    it("RF-MEM-07: no goal and no meaningful script -> nothing saved rather than a filler key", async () => {
        const r = await curateTurn({ goal: "", script: "   ", output: "", state: {} }, undefined);
        expect(r.saved).toBeNull();
    });
});
describe("RNF-MEM-01: exactly one sub-LLM call per turn", () => {
    it("RNF-MEM-01: naming and recall share one provider call", async () => {
        const q = reply({ key: "a_b_fix", summary: "S.", recall: [] });
        await curateTurn({ ...base, state: {} }, q);
        expect(q).toHaveBeenCalledTimes(1);
    });
});
describe("RF-MEM-07: the fallback never names a memory after code", () => {
    it.each(["console.log(1)", "fs.read('src/repl/envelope.ts')", "AGENT_STATE.parser_status = 'ok'"])("RF-MEM-07: no goal + script %s -> nothing saved (no code-word key)", async (script) => {
        const r = await curateTurn({ goal: "", script, output: "ok", state: {} }, undefined);
        expect(r.saved).toBeNull();
    });
});
