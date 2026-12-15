// I0b (docs/TIMEOUT_PLAN.md §7): the narrative character caps drop from 2000 to 1500.
// Each test asserts observable truncation at the public surface, never a constant's value.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFakeBackend } from "../../src/rlm/backend.js";
import { generateContext } from "../../src/repl/context.js";
import { normalizeSituation } from "../../src/repl/situation.js";
import { buildSituationBody, SITUATION_REL } from "../../src/repl/learning-v3.js";
const CAP = 1500;
function action() {
    return {
        input: 'fs.write_file("out.txt", "data")',
        output: "ok",
        ok: true,
        durationMs: 1,
    };
}
describe("RNF-22: [CONTEXT] specific and general are hard-capped at 1500 chars", () => {
    it("RNF-22: a specific response of 3000 chars is cut to exactly 1500", async () => {
        const backend = createFakeBackend(["x".repeat(3000)]);
        const r = await generateContext(action(), null, (p) => backend.complete(p));
        expect(r.state?.specific.length).toBe(CAP);
    });
    it("RNF-22: a merged general of 3000 chars is cut to exactly 1500", async () => {
        const backend = createFakeBackend(["s", "y".repeat(3000)]);
        const r = await generateContext(action(), { general: "prev", turn: 1 }, (p) => backend.complete(p));
        expect(r.state?.general.length).toBe(CAP);
    });
    it("RNF-22: a specific response of exactly 1500 chars is kept whole (no over-truncation)", async () => {
        const text = "z".repeat(CAP);
        const backend = createFakeBackend([text]);
        const r = await generateContext(action(), null, (p) => backend.complete(p));
        expect(r.state?.specific).toBe(text);
    });
});
describe("RNF-2003: [SITUATION] body is hard-capped at 1500 chars", () => {
    it("RNF-2003: normalizeSituation cuts a 5000-char reading to 1500", () => {
        expect(normalizeSituation("x".repeat(5000)).length).toBe(CAP);
    });
    it("RNF-2003: normalizeSituation keeps a 1500-char reading whole (boundary)", () => {
        expect(normalizeSituation("q".repeat(CAP)).length).toBe(CAP);
    });
    it("RNF-2003: normalizeSituation cuts a 1501-char reading to 1500 (off-by-one sentinel)", () => {
        expect(normalizeSituation("q".repeat(CAP + 1)).length).toBe(CAP);
    });
});
describe("RF-2002: the [SITUATION] section body the learner publishes is capped at 1500 chars", () => {
    let dir;
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-i0b-"));
        fs.mkdirSync(path.dirname(path.join(dir, SITUATION_REL)), { recursive: true });
    });
    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });
    it("RF-2002: buildSituationBody cuts a stored 5000-char reading to 1500", () => {
        fs.writeFileSync(path.join(dir, SITUATION_REL), JSON.stringify({ text: "w".repeat(5000) }));
        expect(buildSituationBody(dir)?.length).toBe(CAP);
    });
    it("RF-2002: buildSituationBody keeps a stored 1500-char reading whole (boundary)", () => {
        fs.writeFileSync(path.join(dir, SITUATION_REL), JSON.stringify({ text: "w".repeat(CAP) }));
        expect(buildSituationBody(dir)?.length).toBe(CAP);
    });
});
