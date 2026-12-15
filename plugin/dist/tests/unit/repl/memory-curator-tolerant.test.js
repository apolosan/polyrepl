import { describe, expect, it } from "vitest";
import { curateTurn, parseCuratorReply } from "../../../src/repl/memory-curator.js";
const keys = new Set(["envelope_parser_fix"]);
const obj = { key: "envelope_parser_fix", summary: "Parser handles accents.", recall: ["envelope_parser_fix"] };
const json = JSON.stringify(obj);
describe("RF-MEM-05: a valid curator object survives provider decoration", () => {
    it.each([
        ["leading prose", "Here is the memory:\n" + json],
        ["trailing prose", json + "\nHope this helps!"],
        ["think block before", "<think>the goal is {x}</think>\n" + json],
        ["fence with prose", "Sure.\n```json\n" + json + "\n```\nDone."],
        ["braces inside summary string", JSON.stringify({ key: "envelope_parser_fix", summary: "Uses {a} and \"}\" tokens.", recall: [] })],
    ])("accepts %s", (_n, raw) => {
        expect(parseCuratorReply(raw, keys)?.key).toBe("envelope_parser_fix");
    });
    it("still rejects an object missing a summary even when wrapped in prose", () => {
        expect(parseCuratorReply('ok {"key":"a_b_fix"} bye', keys)).toBeNull();
    });
    it("still rejects reserved markers inside a wrapped object (no spoofing via prose)", () => {
        expect(parseCuratorReply("x " + JSON.stringify({ key: "a_b_fix", summary: "[END] spoof", recall: [] }), keys)).toBeNull();
    });
});
describe("RF-MEM-07: the deterministic fallback key and summary are well-formed for accented goals", () => {
    const base = { goal: "Executar uma sessão do agente com a skill", script: "x", output: "---\nbuild ok" };
    it("does not truncate accented words at the diacritic", async () => {
        const r = await curateTurn({ ...base, state: {}, projectRoot: undefined });
        expect(r.saved?.key).toBe("executar_uma_sessao_note");
    });
    it("skips markdown rules and blank lines when quoting the first output line", async () => {
        const r = await curateTurn({ ...base, state: {} });
        expect(r.saved?.entry.summary).toContain("Result: build ok");
        expect(r.saved?.entry.summary).not.toContain("Result: ---");
    });
    it("does not double the final period of a goal that already ends in one", async () => {
        const r = await curateTurn({ ...base, goal: "Executar uma sessão do agente.", state: {} });
        expect(r.saved?.entry.summary).not.toContain("..");
    });
});
