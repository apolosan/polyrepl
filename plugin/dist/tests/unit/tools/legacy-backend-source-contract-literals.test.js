// RF-SEAM-09 (addendum found at Stage 3): two more literals that immutable suites scan in the legacy
// backend files — the tool-turn error-channel form (model-text-cap RF-ANY-18b) and the 13 envelope
// inputs on the success path (repl-conformance RF-CONF-01). The Stage 1 inventory missed them, so
// they are pinned here for the backends still to migrate and for the migrated ones.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
const read = (rel) => readFileSync(join(process.cwd(), rel), "utf8");
const INPUTS = ["mcp", "env", "stateKeys", "agentVersion", "input", "output", "helpers", "learning", "situation", "recommendedActions", "context", "reflection", "dump"];
describe("RF-SEAM-09: the tool-turn error channel stays empty (RF-ANY-18b)", () => {
    for (const file of ["src/tools/luarepl.ts", "src/tools/pyrepl.ts", "src/tools/jsrepl.ts"]) {
        it(`RF-ANY-18b: ${file} renders a failed tool turn through toolTurnResult(..., { singleRender: true })`, () => {
            expect(read(file)).toContain("toolTurnResult(payload.tool, { singleRender: true })");
        });
    }
    it("RF-ANY-18b: shellrepl keeps the reference form of the empty error channel", () => {
        expect(read("src/tools/shellrepl.ts")).toContain('payload.kind === "tool" ? "" : (turnError ?? "unknown")');
    });
});
describe("RF-SEAM-09: the last buildEnvelope block of a backend feeds all 13 sections", () => {
    for (const file of ["src/tools/luarepl.ts", "src/tools/pyrepl.ts", "src/tools/jsrepl.ts", "src/tools/shellrepl.ts"]) {
        it(`RF-CONF-01: ${file}`, () => {
            const blocks = read(file).split("buildEnvelope({").slice(1);
            expect(blocks.length).toBeGreaterThan(0);
            const last = blocks[blocks.length - 1];
            const missing = INPUTS.filter((key) => !new RegExp(`(?:^|[\\s{,])${key}\\s*[:,]`).test(last));
            expect(missing, `${file} missing`).toEqual([]);
        });
    }
});
