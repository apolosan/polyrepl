// tests/unit/reflection-toggle.test.ts
//
// RF-NARR-REG (§5.4 of docs/REGRESSION_FIX.md): the /polyrepl reflection on|off switch.
//
// Contract under test:
//   - the flag lives in .agent/polyrepl-state.json (key __polyrepl_reflection_active__);
//   - OFF renders NO [REFLECTION]/[REFLEXÃO] section AT ALL — not an empty header,
//     not a placeholder, not a degradation notice (the section is ABSENT);
//   - OFF also issues no reflection sub-LLM call (the analysis is not paid for);
//   - a corrupt state file fails OPEN (the reflection stays ON) with a visible error;
//   - an invalid usage never changes the flag.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { parseReflectionToggle, recallReflectionActive, rememberReflectionActive, REFLECTION_ACTIVE_KEY, } from "../../src/repl/reflection-flag.js";
import { runLearnerPipeline, resetLearnerPipelineForTests } from "../../src/repl/learner-pipeline.js";
import { buildEnvelope } from "../../src/repl/envelope.js";
import { baseInput, makeClock, makeFakeQuery, makeTimers, REFLECTION_SCORED, SPECIFIC, tmpRoot, } from "./narrative-harness.js";
let tmpDir;
let originalCwd;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-reflection-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    resetLearnerPipelineForTests();
});
afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLearnerPipelineForTests();
});
/** Invoke the /polyrepl command handler and return the notified text. */
async function runCommand(args) {
    const pi = {
        getActiveTools: vi.fn(() => ["read", "bash", "polyrepl"]),
        getAllTools: vi.fn(() => [
            { name: "read", sourceInfo: { source: "builtin" } },
            { name: "bash", sourceInfo: { source: "builtin" } },
            { name: "polyrepl", sourceInfo: { source: "builtin" } },
        ]),
        setActiveTools: vi.fn(),
        notify: vi.fn(),
    };
    let handler = async () => { };
    const api = {
        registerCommand: (_n, def) => {
            handler = def.handler;
        },
        getActiveTools: pi.getActiveTools,
        getAllTools: pi.getAllTools,
        setActiveTools: pi.setActiveTools,
    };
    registerPolyreplCommand(api);
    await handler(args, { ui: { notify: pi.notify }, cwd: tmpDir });
    return pi.notify.mock.calls.map((c) => c[0]).join("\n");
}
/** Run one pipeline turn against the fake sub-LLM and return the result + the fake. */
async function oneTurn(root) {
    const c = makeClock();
    const timers = makeTimers();
    const fake = makeFakeQuery(c.clock);
    fake.canned.set("specific", SPECIFIC);
    fake.canned.set("reflection", REFLECTION_SCORED);
    const result = await runLearnerPipeline(baseInput(root, c.clock, timers, { llmQuery: fake.query }));
    return { reflection: result.reflection, reflectionCalled: fake.kinds().includes("reflection") };
}
describe("RF-NARR-REG §5.4: the reflection switch", () => {
    it("RF-NARR-REG-T9a: OFF renders NO [REFLECTION] section and issues no reflection call", async () => {
        const root = tmpRoot("polyrepl-refl-off-");
        try {
            rememberReflectionActive(false, root);
            const { reflection, reflectionCalled } = await oneTurn(root);
            expect(reflection).toBeUndefined();
            expect(reflectionCalled).toBe(false);
            const envelope = buildEnvelope({
                env: { lang: "js", node: "22", rep: "node bridge.mjs", polyrepl: "0.26.0" },
                stateKeys: [],
                agentVersion: 2,
                input: "print(1)",
                output: "1",
                reflection,
            });
            expect(envelope).not.toContain("REFLECTION");
        }
        finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
    it("RF-NARR-REG-T9b: ON renders the [REFLECTION] section again", async () => {
        const root = tmpRoot("polyrepl-refl-on-");
        try {
            rememberReflectionActive(true, root);
            const { reflection, reflectionCalled } = await oneTurn(root);
            expect(reflection).toContain("[score:+7]");
            expect(reflectionCalled).toBe(true);
        }
        finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
    it("RF-NARR-REG-T10a: the parser accepts on, off and a bare status, and rejects anything else", () => {
        expect(parseReflectionToggle("reflection on")).toEqual({ kind: "reflection", state: "on" });
        expect(parseReflectionToggle("reflection off")).toEqual({ kind: "reflection", state: "off" });
        expect(parseReflectionToggle("reflection")).toEqual({ kind: "reflection", state: "status" });
        expect(parseReflectionToggle("reflection maybe")).toEqual({ kind: "reflection", state: "invalid" });
        expect(parseReflectionToggle("learning on")).toEqual({ kind: "none" });
    });
    it("RF-NARR-REG-T10b: the command persists the choice and the bare command only reports it", async () => {
        const notified = await runCommand("reflection off");
        expect(notified).toContain("reflection: off");
        expect(recallReflectionActive(tmpDir)).toBe(false);
        const state = JSON.parse(fs.readFileSync(path.join(tmpDir, ".agent", "polyrepl-state.json"), "utf8"));
        expect(state[REFLECTION_ACTIVE_KEY]).toBe(false);
        const status = await runCommand("reflection");
        expect(status).toContain("reflection: off");
        expect(recallReflectionActive(tmpDir)).toBe(false);
        await runCommand("reflection on");
        expect(recallReflectionActive(tmpDir)).toBe(true);
    });
    it("RF-NARR-REG-T11: an invalid usage never changes the flag", async () => {
        rememberReflectionActive(true, tmpDir);
        const notified = await runCommand("reflection maybe");
        expect(notified).toContain("usage: /polyrepl reflection on|off");
        expect(recallReflectionActive(tmpDir)).toBe(true);
    });
    it("RF-NARR-REG-T13: a corrupt state file fails OPEN and the error is visible", () => {
        const dir = path.join(tmpDir, ".agent");
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "polyrepl-state.json"), "{ not json");
        const warn = vi.spyOn(console, "warn").mockImplementation(() => { });
        try {
            expect(recallReflectionActive(tmpDir)).toBe(true);
            expect(warn).toHaveBeenCalled();
        }
        finally {
            warn.mockRestore();
        }
    });
});
