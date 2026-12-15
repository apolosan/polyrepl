// tests/unit/strict-follow-command.test.ts
//
// RF-SF-01..04 / RF-SF-09: the /polyrepl strict-follow command surface.
//
// Contract under test:
//   - "/polyrepl strict-follow on|off" flips both switches and reports it;
//   - "/polyrepl strict-follow <target> on|off" flips one switch and reports it;
//   - a bare "/polyrepl strict-follow" reports the current state of both switches;
//   - an invalid usage reports the usage line and changes NOTHING;
//   - the new subdomain is discoverable in the menu AND in the panel (parity).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rmrf } from "../helpers/tmpdir.js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { buildPolyreplPanelModel } from "../../src/tools/polyrepl-panel.js";
import { recallStrictFollow, rememberStrictFollow } from "../../src/repl/strict-follow-flag.js";
import { rememberLearningActive } from "../../src/repl/learning-flag.js";
import { resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { setLiveLocaleForTests } from "../../src/i18n/index.js";
let root = "";
let originalCwd;
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-strict-cmd-"));
    // 2026-11-20 (user decision): fresh installs ship strict-follow ON; these tests pin the OFF baseline explicitly.
    rememberStrictFollow("all", false, root);
    originalCwd = process.cwd();
    process.chdir(root);
    resetLiveLanguageForTests();
    setLiveLocaleForTests("en-us", process.cwd());
});
afterEach(() => {
    process.chdir(originalCwd);
    resetLiveLanguageForTests();
    setLiveLocaleForTests("en-us", process.cwd());
    rmrf(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
});
function makeFakePi() {
    const active = ["read", "bash", "polyrepl"];
    const all = active.map((name) => ({ name, sourceInfo: { source: "builtin" } }));
    return {
        getActiveTools: vi.fn(() => [...active]),
        getAllTools: vi.fn(() => all),
        setActiveTools: vi.fn(),
        notify: vi.fn(),
    };
}
async function runCommand(args) {
    const pi = makeFakePi();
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
    await handler(args, { ui: { notify: pi.notify }, cwd: root });
    return pi.notify.mock.calls.map((c) => c[0]).join("\n");
}
describe("RF-SF-01..04: the strict-follow command", () => {
    it("RF-SF-01: strict-follow on flips BOTH switches and says so", async () => {
        const notice = await runCommand("strict-follow on");
        expect(recallStrictFollow(root)).toEqual({ reflection: true, recommended_actions: true });
        expect(notice.toLowerCase()).toContain("strict-follow");
        expect(notice.toLowerCase()).toContain("on");
    });
    it("RF-SF-02: strict-follow reflection on flips ONLY the reflection switch", async () => {
        const notice = await runCommand("strict-follow reflection on");
        expect(recallStrictFollow(root)).toEqual({ reflection: true, recommended_actions: false });
        expect(notice.toLowerCase()).toContain("reflection");
    });
    it("RF-SF-03: strict-follow off restores the advisory behaviour for both switches", async () => {
        await runCommand("strict-follow on");
        const notice = await runCommand("strict-follow off");
        expect(recallStrictFollow(root)).toEqual({ reflection: false, recommended_actions: false });
        expect(notice.toLowerCase()).toContain("off");
    });
    it("RF-SF-03: a bare strict-follow reports the current state of both switches", async () => {
        await runCommand("strict-follow reflection on");
        const notice = await runCommand("strict-follow");
        expect(notice.toLowerCase()).toContain("reflection");
        expect(notice).toMatch(/on/i);
        expect(notice).toMatch(/off/i);
    });
    it("RF-SF-03: the status exposes the PERSISTED state, not only the effective one", async () => {
        // The switch was persisted while the learner was ON and the learner was turned OFF
        // afterwards. The effective strictness is advisory (no recommendations to follow),
        // but the status must still show what is PERSISTED — hiding it made the user's
        // stored choice invisible and un-diagnosable.
        rememberStrictFollow("recommended_actions", true, root);
        rememberLearningActive(false, root);
        const notice = await runCommand("strict-follow");
        expect(recallStrictFollow(root).recommended_actions, "the persisted switch is on").toBe(true);
        expect(notice).toContain("recommended_actions=on");
        expect(notice).toContain("effective recommended_actions=off");
    });
    it("RF-SF-04: an invalid usage reports the usage line and changes NOTHING", async () => {
        const notice = await runCommand("strict-follow bogus on");
        expect(notice.toLowerCase()).toContain("usage");
        expect(recallStrictFollow(root)).toEqual({ reflection: false, recommended_actions: false });
    });
});
describe("RF-SF-09: the strict-follow subdomain is discoverable", () => {
    it("RF-SF-09: the menu lists the strict-follow command", async () => {
        const menu = await runCommand(undefined);
        expect(menu).toMatch(/\[ \] \/polyrepl strict-follow/);
    });
    it("RF-SF-09: the panel lists the same command as the menu", async () => {
        const menuTokens = new Set([...(await runCommand(undefined)).matchAll(/^\s*\[ \] \/polyrepl ([A-Za-z0-9.-]+)/gm)].map((m) => m[1]));
        const panelTokens = new Set(buildPolyreplPanelModel(makeFakePi())
            .pages.find((p) => p.id === "commands")
            .rows.filter((r) => r.kind === "command")
            .map((r) => r.token));
        expect(panelTokens.has("strict-follow")).toBe(true);
        expect(menuTokens.has("strict-follow")).toBe(true);
    });
});
describe("RF-SF-10..12: strict-follow recommended_actions REQUIRES the unsupervised learner", () => {
    it("RF-SF-10: with the learner OFF, strict-follow recommended_actions on is REFUSED", async () => {
        rememberLearningActive(false, root);
        const notice = await runCommand("strict-follow recommended_actions on");
        expect(notice.toLowerCase()).toContain("learning");
        expect(recallStrictFollow(root)).toEqual({ reflection: false, recommended_actions: false });
    });
    it("RF-SF-11: with the learner ON, the same command is accepted", async () => {
        rememberLearningActive(true, root);
        await runCommand("strict-follow recommended_actions on");
        expect(recallStrictFollow(root).recommended_actions).toBe(true);
    });
    it("RF-SF-12: strict-follow on with the learner OFF applies the reflection switch only", async () => {
        rememberLearningActive(false, root);
        const notice = await runCommand("strict-follow on");
        expect(recallStrictFollow(root)).toEqual({ reflection: true, recommended_actions: false });
        expect(notice.toLowerCase()).toContain("learning");
    });
    it("RF-SF-12: strict-follow off always clears both switches, learner or not", async () => {
        rememberLearningActive(true, root);
        await runCommand("strict-follow on");
        rememberLearningActive(false, root);
        await runCommand("strict-follow off");
        expect(recallStrictFollow(root)).toEqual({ reflection: false, recommended_actions: false });
    });
});
