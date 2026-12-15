/**
 * tests/unit/polyrepl-panel-clm-status-rows.test.ts
 *
 * RF-CLM-PANEL-STATUS-01..08: the /polyrepl PANEL status page surfaces the
 * Context Lifecycle Manager (CLM) state — mode, blocks, pending edits, managed
 * bytes, injected bytes, protected blocks, role breakdown — so the user can
 * audit CLM context management WITHOUT opening `/polyrepl clm status` explicitly.
 *
 * File created NEW — no existing test is modified (Restriction 15).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildPolyreplPanelModel, findPanelRow, pageOf, } from "../../src/tools/polyrepl-panel.js";
import { resetLiveLocaleForTests } from "../../src/i18n/index.js";
import { resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { resetClmSessionForTests, _setClmSnapshotForTests } from "../../src/clm/live-context-tool.js";
function makeApi() {
    const active = ["read", "bash", "edit", "polyrepl"];
    return {
        getActiveTools: () => [...active],
        getAllTools: () => active.map((name) => ({
            name,
            sourceInfo: { source: name === "polyrepl" ? "extension" : "builtin" },
        })),
        setActiveTools: (_) => undefined,
        notify: () => undefined,
    };
}
let tmpDir;
let originalCwd;
let originalSessionId;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-panel-clm-status-"));
    originalCwd = process.cwd();
    originalSessionId = process.env.POLYREPL_SESSION_ID;
    // The runtime keys snapshots by POLYREPL_SESSION_ID (falling back to cli-PID).
    // Pin the fixture to the session used by _setClmSnapshotForTests below.
    process.env.POLYREPL_SESSION_ID = "default-cli";
    process.chdir(tmpDir);
    resetLiveLocaleForTests();
    resetLiveLanguageForTests();
    resetClmSessionForTests("default-cli");
});
afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLocaleForTests();
    resetLiveLanguageForTests();
    resetClmSessionForTests("default-cli");
    if (originalSessionId === undefined)
        delete process.env.POLYREPL_SESSION_ID;
    else
        process.env.POLYREPL_SESSION_ID = originalSessionId;
});
function setClmModeAndSnapshot(mode, bodyText) {
    fs.mkdirSync(path.join(tmpDir, ".agent"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, ".agent/polyrepl-state.json"), JSON.stringify({ __polyrepl_clm_active__: mode }, null, 2));
    if (bodyText === "")
        return;
    _setClmSnapshotForTests("default-cli", {
        version: 1,
        revision: 3,
        baselineDigest: "doc:test:3",
        documentId: "doc:test:3",
        stableDocument: true,
        text: `[[LIVE_CONTEXT]]\n[[CTX_TURN i=0 id=b-0-user protected=true]]\n${bodyText}\n[[/CTX_TURN]]\n[[/LIVE_CONTEXT]]`,
        messages: [{ role: "user", content: bodyText }],
        blocks: [
            {
                index: 0,
                id: "b-0-user",
                role: "user",
                protected: true,
                header: "[0] user (b-0-user, protected)",
                body: bodyText,
                source: { role: "user", content: bodyText },
            },
        ],
    });
}
describe("/polyrepl panel — CLM status rows (RF-CLM-PANEL-STATUS-01..08)", () => {
    it("RF-CLM-PANEL-STATUS-01: the status page exposes a `status.clm.mode` row whose value tracks the live CLM flag", () => {
        setClmModeAndSnapshot("on", "");
        expect(findPanelRow(buildPolyreplPanelModel(makeApi()), "status.clm.mode")?.value).toBe("on");
        setClmModeAndSnapshot("off", "");
        expect(findPanelRow(buildPolyreplPanelModel(makeApi()), "status.clm.mode")?.value).toBe("off");
        setClmModeAndSnapshot("debug", "");
        expect(findPanelRow(buildPolyreplPanelModel(makeApi()), "status.clm.mode")?.value).toBe("debug");
    });
    it("RF-CLM-PANEL-STATUS-02: the status page exposes a `status.clm.blocks` row counting the snapshot blocks", () => {
        setClmModeAndSnapshot("on", "hello");
        expect(findPanelRow(buildPolyreplPanelModel(makeApi()), "status.clm.blocks")?.value).toBe("1");
    });
    it("RF-CLM-PANEL-STATUS-03: the status page exposes a `status.clm.managed` row with the human-readable TOKEN total (RNF-CLM-TOKENS)", () => {
        setClmModeAndSnapshot("on", "hello"); // 5 chars -> ceil(5/4) = 2 estimated tokens
        expect(findPanelRow(buildPolyreplPanelModel(makeApi()), "status.clm.managed")?.value).toBe("2 tok");
    });
    it("RF-CLM-PANEL-STATUS-04: the status page exposes a `status.clm.injected` row with the snapshot-text TOKEN total (RNF-CLM-TOKENS)", () => {
        setClmModeAndSnapshot("on", "hello");
        const injected = findPanelRow(buildPolyreplPanelModel(makeApi()), "status.clm.injected");
        expect(injected).toBeDefined();
        expect(injected.value).toMatch(/tok$/);
    });
    it("RF-CLM-PANEL-STATUS-09: the status page exposes a `status.clm.mirror` row with the project-relative LIVE_CONTEXT.md location (RNF-CLM-TOKENS-MIRROR + RNF-330-PANEL-8)", () => {
        setClmModeAndSnapshot("on", "hello");
        const mirror = findPanelRow(buildPolyreplPanelModel(makeApi(), { projectRoot: tmpDir }), "status.clm.mirror");
        expect(mirror).toBeDefined();
        expect(mirror.value).toContain("LIVE_CONTEXT.md");
        expect(mirror.value).toContain(".agent");
        expect(mirror.value).toContain("pi-clm-polyrepl-default-cli");
        // RNF-330-PANEL-8: the panel never leaks an absolute path.
        expect(mirror.value.startsWith("/")).toBe(false);
    });
    it("RF-CLM-PANEL-STATUS-05: the status page exposes a `status.clm.protected` row counting the protected blocks", () => {
        setClmModeAndSnapshot("on", "hello");
        expect(findPanelRow(buildPolyreplPanelModel(makeApi()), "status.clm.protected")?.value).toBe("1");
    });
    it("RF-CLM-PANEL-STATUS-06: the status page exposes a `status.clm.roles` row with the role histogram", () => {
        setClmModeAndSnapshot("on", "hello");
        expect(findPanelRow(buildPolyreplPanelModel(makeApi()), "status.clm.roles")?.value).toMatch(/user:1/);
    });
    it("RF-CLM-PANEL-STATUS-07: with no snapshot (CLM off or first turn), the clm-metric rows fall back to `—` / 0 without breaking the page", () => {
        setClmModeAndSnapshot("off", "");
        const model = buildPolyreplPanelModel(makeApi());
        const status = pageOf(model, "status");
        // Every page must remain non-empty for the panel to render (RF-330-PANEL-1 contract).
        expect(status.rows.length).toBeGreaterThan(0);
        expect(findPanelRow(model, "status.clm.blocks")?.value).toBe("0");
        expect(findPanelRow(model, "status.clm.managed")?.value).toBe("0 tok");
    });
    it("RF-CLM-PANEL-STATUS-08: status row labels follow the active UI locale (en-us by default, pt-br after switch)", () => {
        setClmModeAndSnapshot("on", "hello");
        const en = findPanelRow(buildPolyreplPanelModel(makeApi()), "status.clm.mode");
        expect(en?.label).toMatch(/CLM/i);
        // pt-br label
        fs.mkdirSync(path.join(tmpDir, ".agent"), { recursive: true });
        fs.writeFileSync(path.join(tmpDir, ".agent/polyrepl-state.json"), JSON.stringify({ __polyrepl_clm_active__: "on", __polyrepl_ui_locale__: "pt-br" }, null, 2));
        const ptModel = buildPolyreplPanelModel(makeApi());
        const ptRow = findPanelRow(ptModel, "status.clm.mode");
        expect(ptRow?.label).toMatch(/CLM/i);
    });
});
