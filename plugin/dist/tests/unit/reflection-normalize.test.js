// tests/unit/reflection-normalize.test.ts
//
// RF-172: the [REFLECTION] analysis axes are emitted in canonical 5W2H order —
//   what, who, when, where, why, how, how_much, simplify, prohibition —
//   with reinforcement LAST (user decision 2026-08-29; supersedes the
//   RF-170.canon axis order).
// RF-173: uniqueness is enforced DETERMINISTICALLY on the printed analysis:
//   repeated axes are deduped (first occurrence wins) by a pure normalizer
//   before the envelope is rendered — prompt rules alone proved insufficient.
// RF-174: [reinforcement] is ALWAYS present in a sub-LLM analysis and ALWAYS
//   carries [score: ±N]; the harness synthesizes the line when the sub-LLM
//   omits it or omits the score. Degradation notices (RF-69) stay analysis-free.
import { describe, expect, it } from "vitest";
import { normalizeReflectionAnalysis } from "../../src/repl/normalize-reflection.js";
// The exact failing shape reported by the user on 2026-08-29: duplicated
// [what], wrong order (why before when/who), wrapped continuation lines.
const USER_EXAMPLE = [
    "1. [what] A single Python driver issued eight separate grep subprocesses.",
    "2. [what] Output enumerates file counts per pattern.",
    "3. [why] The agent is constructing a mental map of where AGENT_STATE is referenced,",
    "   including snapshot and restore_snapshot.",
    "4. [where] Touchpoints span src/lua/helpers/ and src/repl/.",
    "5. [when] Run completed successfully with status ok.",
    "6. [who] No human or external actor is implicated.",
    "7. [how] Each subprocess uses fixed-string pattern matching.",
    "8. [how_much] script_bytes 594 produced output_bytes 1355.",
    "9. [simplify] The eight subprocesses could be collapsed into one.",
    "10. [prohibition] The script only reads the repository tree.",
    "11. [reinforcement] Positive signal: clean completion. [score: +2]",
].join("\n");
function axesOf(normalized) {
    return [...normalized.matchAll(/^\s*\d+\.\s*\[([a-z_]+)\]/gm)].map((m) => m[1]);
}
describe("RF-173: uniqueness enforced on the printed analysis", () => {
    it("RF-173.1: repeated [what] findings are deduped — first occurrence wins", () => {
        const out = normalizeReflectionAnalysis(USER_EXAMPLE);
        expect(axesOf(out).filter((a) => a === "what")).toHaveLength(1);
        expect(out).toContain("eight separate grep subprocesses");
        expect(out).not.toContain("Output enumerates file counts");
    });
    it("RF-173.2: wrapped continuation lines join their parent finding (no content loss)", () => {
        const out = normalizeReflectionAnalysis(USER_EXAMPLE);
        expect(out).toContain("including snapshot and restore_snapshot");
        expect(out).not.toMatch(/\d+\.\s+including snapshot/);
    });
});
describe("RF-172: canonical 5W2H order on the printed analysis", () => {
    it("RF-172.1: the user-reported example is reordered to the 5W2H sequence", () => {
        const out = normalizeReflectionAnalysis(USER_EXAMPLE);
        expect(axesOf(out)).toEqual([
            "what", "who", "when", "where", "why",
            "how", "how_much", "simplify", "prohibition", "reinforcement",
        ]);
    });
    it("RF-172.2: a reinforcement-first sub-LLM response is reordered so reinforcement is LAST", () => {
        const raw = "1. [reinforcement] [score: +5] ok\n2. [what] did x\n3. [why] because y";
        const out = normalizeReflectionAnalysis(raw);
        expect(axesOf(out)).toEqual(["what", "why", "reinforcement"]);
    });
    it("RF-172.3: findings are renumbered sequentially after reordering", () => {
        const out = normalizeReflectionAnalysis(USER_EXAMPLE);
        const nums = [...out.matchAll(/^(\d+)\.\s/gm)].map((m) => Number(m[1]));
        expect(nums).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    });
});
describe("RF-174: [reinforcement] always present, always scored", () => {
    it("RF-174.1: a missing [reinforcement] line is synthesized with an explicit score", () => {
        const out = normalizeReflectionAnalysis("1. [what] did x\n2. [how] via y");
        expect(axesOf(out)).toEqual(["what", "how", "reinforcement"]);
        expect(out).toMatch(/\[reinforcement\].*\[score:\s*[+-]?\d+\]/);
    });
    it("RF-174.2: a [reinforcement] line without a score gets [score: +0] appended", () => {
        const out = normalizeReflectionAnalysis("1. [what] x\n2. [reinforcement] went fine");
        expect(out).toMatch(/\[reinforcement\] went fine \[score: \+0\]/);
    });
    it("RF-174.3: an existing score is preserved verbatim", () => {
        const out = normalizeReflectionAnalysis("1. [reinforcement] solid [score: +7]");
        expect(out).toContain("[score: +7]");
        expect(out).not.toContain("[score: +0]");
    });
    it("RF-174.4: an empty sub-LLM body still yields a scored reinforcement line", () => {
        const out = normalizeReflectionAnalysis("");
        expect(out).toMatch(/\[reinforcement\].*\[score:\s*[+-]?\d+\]/);
    });
});
