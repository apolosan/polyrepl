// tests/integration/polyrepl-goal-error-turn.test.ts
// RF-3225: a polyrepl turn that FAILS still carries the host sections. Measured 2026-11-19
// (ai-job-search session): the Lua backend throws its error envelope, the throw skipped the host
// decoration, and every failing turn after a new request lost [MEMORY] and [GOAL] — the agent
// stopped seeing the new objective. Real Lua backend; no sub-LLM (fallback curator).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { polyreplTool, rememberLanguage } from "../../src/tools/polyrepl.js";
import { resetSessionsForTests as resetLua } from "../../src/tools/luarepl.js";
import { useReplScriptMode } from "../helpers/repl-script-mode.js";
import { rememberGoal } from "../../src/repl/goal-store.js";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-goal-error-"));
afterAll(async () => { await resetLua(); fs.rmSync(root, { recursive: true, force: true }); });
const GOAL = "Answer the profile questions about the career-ops project";
const order = (text) => ["## [MEMORY]", "## [GOAL]", "## [END]"].map((h) => text.lastIndexOf(h));
// @slow: real Lua interpreter.
describe("RF-3225: failing turns keep [MEMORY] and [GOAL]", () => {
    it("RF-3225: a Lua runtime error still shows the ACTIVE goal and the memory before [END]", async () => {
        useReplScriptMode(root);
        rememberLanguage("lua", root);
        rememberGoal({ active: true, text: GOAL, origin: "inferred", criteria: ["each answer cites the profile"], status: "active", createdAt: "2026-11-19T14:38:31Z", turnId: "start-2" }, root);
        const err = await polyreplTool.execute("goal-err-1", { code: "error('boom from lua')", timeout_ms: 60_000 }, undefined, undefined, { cwd: root })
            .then(() => undefined, (e) => e);
        expect(err).toBeInstanceOf(Error);
        const text = err.message;
        expect(text).toContain("boom from lua"); // the failure itself is preserved
        expect(text).toContain("Objective: " + GOAL);
        const idx = order(text);
        expect(idx.every((i) => i >= 0), text.slice(-600)).toBe(true);
        expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    }, 120_000);
    it("RF-3225: the error is still REPORTED as a failure (the agent must not mistake it for success)", async () => {
        await expect(polyreplTool.execute("goal-err-2", { code: "error('second failure')", timeout_ms: 60_000 }, undefined, undefined, { cwd: root })).rejects.toThrow(/second failure/);
    }, 120_000);
    it("RF-3225: a successful turn after a failure keeps showing the same goal", async () => {
        const r = await polyreplTool.execute("goal-err-3", { code: "print('recovered')", timeout_ms: 60_000 }, undefined, undefined, { cwd: root });
        const text = r.content.find((c) => c.type === "text")?.text ?? "";
        expect(text).toContain("recovered");
        expect(text).toContain("Objective: " + GOAL);
    }, 120_000);
    it("RF-3225: a cancelled turn (no envelope) is rethrown untouched — no host sections are invented", async () => {
        const ac = new AbortController();
        ac.abort();
        const err = await polyreplTool.execute("goal-err-4", { code: "print('never')", timeout_ms: 60_000 }, ac.signal, undefined, { cwd: root })
            .then(() => undefined, (e) => e);
        expect(err).toBeInstanceOf(Error);
        expect(err.message).not.toContain("## [GOAL]");
    }, 120_000);
});
