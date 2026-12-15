// RF-3222 — [GOAL]/[OBJETIVO] is a first-class envelope section placed before [END]/[FIM].
import { describe, expect, it } from "vitest";
import { buildEnvelope, insertGoalSection } from "../../../src/repl/envelope.js";
import { goalSectionBody } from "../../../src/repl/goal-state.js";
const goal = { active: true, text: "Fix parser", origin: "explicit", criteria: ["tests pass", "api same"], status: "active", createdAt: "t", turnId: "t1" };
const env = "## [ENV]\n```text\nx\n```\n\n## [OUTPUT]\n```text\nok\n```\n\n## [END]";
describe("RF-3222: goal section placement and style", () => {
    it("RF-3222: section sits immediately before END, same header + fence style", () => {
        const out = insertGoalSection(env, goalSectionBody(goal));
        expect(out).toMatch(/## \[GOAL\]\n```text\nObjective: Fix parser[\s\S]*```\n\n## \[END\]$/);
        expect(out.indexOf("## [OUTPUT]")).toBeLessThan(out.indexOf("## [GOAL]"));
        expect(out.match(/## \[END\]/g)).toHaveLength(1);
    });
    it("RF-3222: works on a real built envelope (END stays last)", () => {
        const real = buildEnvelope({ env: { lang: "js", node: "v22", rep: "r", polyrepl: "1" }, stateKeys: [], agentVersion: 1, input: "i", output: "o" });
        const out = insertGoalSection(real, goalSectionBody(goal));
        expect(out.trimEnd().endsWith("## [END]")).toBe(true);
        expect(out).toContain("## [GOAL]");
    });
    it("RF-3222: envelope without END gets the section appended", () => {
        expect(insertGoalSection("## [OUTPUT]\n```text\nok\n```", "b")).toContain("## [GOAL]\n```text\nb\n```");
    });
});
