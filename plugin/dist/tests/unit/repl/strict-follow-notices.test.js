// tests/unit/repl/strict-follow-notices.test.ts
//
// RF-SF-05 / RF-SF-06 / RF-SF-08 / RNF-SF-05: the strict notices.
//
// Contract under test:
//   - OFF (the default) keeps the shipped ADVISORY notice of each section;
//   - ON replaces it with a MANDATORY notice that OBLIGES the agent to execute or
//     modify its original action so that AT LEAST ONE item of the section is satisfied;
//   - both locales carry their own text (i18n) — the strict notice is never the
//     advisory text with a different colour;
//   - the WASM envelope path and the TypeScript fallback render the SAME notice.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rmrf } from "../../helpers/tmpdir.js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildRecommendedActionsBody } from "../../../src/repl/learning-v3.js";
import { getReflectionNotice } from "../../../src/repl/envelope.js";
import { rememberStrictFollow } from "../../../src/repl/strict-follow-flag.js";
import { rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { setLiveLocaleForTests } from "../../../src/i18n/index.js";
import { setSyncCoreEnabled } from "../../../src/wasm/sync-ops.js";
import { loadCore, resetCoreForTests } from "../../../src/wasm/core.js";
import { buildEnvelope } from "../../../src/repl/envelope.js";
let root = "";
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-strict-notice-"));
    // 2026-11-20 (user decision): fresh installs ship strict-follow ON; these tests pin the OFF baseline explicitly.
    rememberStrictFollow("all", false, root);
    setLiveLocaleForTests("en-us", process.cwd());
    fs.mkdirSync(path.join(root, ".agent", "learning"), { recursive: true });
    fs.writeFileSync(path.join(root, ".agent", "learning", "recommendations.json"), JSON.stringify({
        active: true,
        lines: [{ text: "run the typecheck before the next commit", score: 8.5, similarity: 0.91 }],
    }), "utf8");
});
afterEach(() => {
    setLiveLocaleForTests("en-us", process.cwd());
    setSyncCoreEnabled(true);
    rmrf(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
});
describe("RF-SF-05: the [RECOMMENDED_ACTIONS] notice follows the strict-follow switch", () => {
    it("RF-SF-05: OFF keeps the shipped advisory notice", () => {
        const body = buildRecommendedActionsBody(root) ?? "";
        expect(body).toContain("RECOMMENDATIONS, not obligations");
        expect(body).not.toMatch(/OBLIGATORY|MANDATORY/);
    });
    it("RF-SF-05: ON replaces it with a notice that OBLIGES one recommended action", () => {
        rememberStrictFollow("recommended_actions", true, root);
        const body = buildRecommendedActionsBody(root) ?? "";
        expect(body).not.toContain("RECOMMENDATIONS, not obligations");
        expect(body).toMatch(/at least one/i);
        expect(body).toMatch(/execute|modify/i);
    });
    it("RNF-SF-05: the pt-BR locale carries its own strict notice", () => {
        rememberStrictFollow("recommended_actions", true, root);
        setLiveLocaleForTests("pt-br", process.cwd());
        const body = buildRecommendedActionsBody(root) ?? "";
        expect(body).toMatch(/pelo menos um/i);
        expect(body).not.toMatch(/at least one/i);
    });
});
describe("RF-SF-06: the [REFLECTION] notice follows the strict-follow switch", () => {
    it("RF-SF-06: OFF keeps the shipped advisory notice", () => {
        expect(getReflectionNotice({ strict: false })).toContain("reflective guidance");
        expect(getReflectionNotice({ strict: false })).not.toMatch(/at least one/i);
    });
    it("RF-SF-06: ON replaces it with a notice that OBLIGES one reflection finding", () => {
        const strict = getReflectionNotice({ strict: true });
        expect(strict).not.toContain("reflective guidance");
        expect(strict).toMatch(/at least one/i);
        expect(strict).toMatch(/execute|modify/i);
    });
    it("RNF-SF-05: the pt-BR locale carries its own strict reflection notice", () => {
        setLiveLocaleForTests("pt-br", process.cwd());
        const strict = getReflectionNotice({ strict: true });
        expect(strict).toMatch(/pelo menos uma/i);
    });
});
describe("RF-SF-08: the WASM core and the TypeScript fallback render the SAME notice", () => {
    it("RF-SF-08: both envelope paths close [REFLECTION] with the strict notice", async () => {
        const core = await loadCore();
        expect(core, "the shipped WASM core must be loadable").not.toBeNull();
        const input = {
            env: { lang: "lua", lua: "5.5.1", rep: "lua5.5 -i", polyrepl: "0.26.0" },
            stateKeys: [],
            agentVersion: 2,
            input: "print(1)",
            output: "1",
            reflection: "1. [what] What happened? The script printed 1.",
            strictFollowReflection: true,
        };
        const viaCore = buildEnvelope(input);
        setSyncCoreEnabled(false);
        const viaTypescript = buildEnvelope(input);
        setSyncCoreEnabled(true);
        const reflectionSection = (envelope) => {
            const start = envelope.indexOf("## [REFLECTION]");
            return start === -1 ? "" : envelope.slice(start);
        };
        expect(reflectionSection(viaCore)).toContain("AT LEAST ONE");
        expect(reflectionSection(viaTypescript)).toContain("AT LEAST ONE");
        expect(reflectionSection(viaCore)).toBe(reflectionSection(viaTypescript));
        resetCoreForTests();
    });
});
describe("RF-SF-13: the recommendation notice follows the EFFECTIVE strictness", () => {
    it("RF-SF-13: with the learner OFF the notice stays advisory even when the switch was persisted", () => {
        rememberStrictFollow("recommended_actions", true, root);
        rememberLearningActive(false, root);
        const body = buildRecommendedActionsBody(root) ?? "";
        expect(body).toContain("RECOMMENDATIONS, not obligations");
        expect(body).not.toMatch(/OBLIGATORY|MANDATORY/);
    });
    it("RF-SF-13: with the learner ON the persisted switch makes the notice mandatory", () => {
        rememberStrictFollow("recommended_actions", true, root);
        rememberLearningActive(true, root);
        const body = buildRecommendedActionsBody(root) ?? "";
        expect(body).toMatch(/OBLIGATORY/);
    });
});
