// RF-CLM-*-corrections: Phase 5 (plan section 11) regressions.
// RED first: every assertion below fails against the pre-correction sources.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { CLM_ACTIVE_KEY, CLM_MODES as FLAG_MODES, recallClmActive, rememberClmActive } from "../../../src/clm/clm-flag.js";
import { CLM_MODES as CONFIG_MODES } from "../../../src/clm/config.js";
import { detectClmProviderWithRegistry, resetClmProviderCacheForTests, resolveClmProvider, setSessionClmProvider, } from "../../../src/clm/provider.js";
import { isClmDebug } from "../../../src/clm/config.js";
import { buildMenu } from "../../../src/tools/builtin-toggle.js";
import { buildPolyreplPanelModel, findPanelRow } from "../../../src/tools/polyrepl-panel.js";
import { registerClmSurface } from "../../../src/clm/wiring.js";
import { t } from "../../../src/i18n/index.js";
let root = "";
let savedProvider;
let savedClm;
let savedCwd = "";
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "clm-corrections-"));
    savedCwd = process.cwd();
    savedProvider = process.env.POLYREPL_CLM_PROVIDER;
    savedClm = process.env.POLYREPL_CLM;
    delete process.env.POLYREPL_CLM;
    resetClmProviderCacheForTests();
});
afterEach(() => {
    setSessionClmProvider(undefined);
    if (savedProvider === undefined)
        delete process.env.POLYREPL_CLM_PROVIDER;
    else
        process.env.POLYREPL_CLM_PROVIDER = savedProvider;
    if (savedClm === undefined)
        delete process.env.POLYREPL_CLM;
    else
        process.env.POLYREPL_CLM = savedClm;
    resetClmProviderCacheForTests();
    fs.rmSync(root, { recursive: true, force: true });
    void savedCwd;
});
function writeFlag(where, mode) {
    fs.mkdirSync(path.join(where, ".agent"), { recursive: true });
    const state = {};
    if (mode !== undefined)
        state[CLM_ACTIVE_KEY] = mode;
    fs.writeFileSync(path.join(where, ".agent", "polyrepl-state.json"), JSON.stringify(state), "utf8");
}
function fakeApi() {
    return {
        getActiveTools: () => ["polyrepl"],
        getAllTools: () => [{ name: "polyrepl", sourceInfo: { source: "extension" } }],
        setActiveTools: () => undefined,
    };
}
describe("RF-CLM-FLAG-ROOT-01: one root for CLM flag reads and writes", () => {
    it("RF-CLM-FLAG-ROOT-01: a flag written to the command root is seen by detection", () => {
        rememberClmActive("off", root);
        const detection = detectClmProviderWithRegistry([], root);
        expect(detection.persistedFlag).toBe("off");
    });
    it("RF-CLM-FLAG-ROOT-01: an absent flag in the command root falls back to the legacy root", () => {
        const legacyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "clm-legacy-"));
        try {
            writeFlag(legacyRoot, "off");
            const detection = detectClmProviderWithRegistry([], root, undefined, legacyRoot);
            expect(detection.persistedFlag).toBe("off");
        }
        finally {
            fs.rmSync(legacyRoot, { recursive: true, force: true });
        }
    });
});
describe("RF-CLM-DETECT-02: versioned npm specs still identify pi-clm", () => {
    it("RF-CLM-DETECT-02: npm:@lolipopshock/pi-clm@1.2.3 delegates", () => {
        const r = resolveClmProvider({ packages: ["npm:@lolipopshock/pi-clm@1.2.3"] });
        expect(r.owner).toBe("pi-clm");
        expect(r.polyreplClmActive).toBe(false);
    });
    it("RF-CLM-DETECT-02: bare pi-clm@2.0.0 delegates; polyrepl@1.0 never matches", () => {
        expect(resolveClmProvider({ installedPackageNames: ["pi-clm@2.0.0"] }).owner).toBe("pi-clm");
        expect(resolveClmProvider({ installedPackageNames: ["polyrepl@1.0"] }).owner).toBe("polyrepl");
    });
});
describe("RF-CLM-DETECT-02: version stripping never breaks path forms", () => {
    it("RF-CLM-DETECT-02: a scoped directory path still identifies pi-clm", () => {
        expect(resolveClmProvider({ packages: ["file:/home/u/@scope/pi-clm"] }).owner).toBe("pi-clm");
        expect(resolveClmProvider({ packages: ["foo@bar/pi-clm"] }).owner).toBe("pi-clm");
    });
    it("RF-CLM-DETECT-02: versioned specs on both npm and git forms delegate", () => {
        expect(resolveClmProvider({ packages: ["npm:@lolipopshock/pi-clm@1.2.3"] }).owner).toBe("pi-clm");
        expect(resolveClmProvider({ packages: ["git:host/x/pi-clm@v1"] }).owner).toBe("pi-clm");
    });
});
describe("RF-CLM-DELEGATE-03: surfaces use the session-aware provider", () => {
    it("RF-CLM-DELEGATE-03: panel honors a session resolution over static detection", () => {
        process.env.POLYREPL_CLM_PROVIDER = "pi-clm";
        setSessionClmProvider(resolveClmProvider({ env: {} }));
        const model = buildPolyreplPanelModel(fakeApi(), { projectRoot: root });
        const mode = findPanelRow(model, "status.clm.mode");
        expect(mode?.value).not.toBe(t("menu.status.clmDelegated"));
    });
    it("RF-CLM-DELEGATE-03: text menu honors a session resolution over static detection", () => {
        process.env.POLYREPL_CLM_PROVIDER = "pi-clm";
        setSessionClmProvider(resolveClmProvider({ env: {} }));
        expect(buildMenu(fakeApi())).not.toContain(t("menu.status.clmDelegated"));
    });
});
describe("RF-CLM-FLAG-ROOT-01: surfaces pass the command root", () => {
    it("RF-CLM-FLAG-ROOT-01: menu and panel read the root that owns the flag", () => {
        const project = fs.mkdtempSync(path.join(os.tmpdir(), "clm-project-"));
        const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "clm-cwd-"));
        const emptyAgent = fs.mkdtempSync(path.join(os.tmpdir(), "clm-agent-"));
        const savedAgentDir = process.env.PI_CODING_AGENT_DIR;
        const savedCwdNow = process.cwd();
        try {
            writeFlag(project, "off");
            process.env.PI_CODING_AGENT_DIR = emptyAgent;
            process.env.POLYREPL_CLM_PROVIDER = "polyrepl";
            process.chdir(elsewhere);
            resetClmProviderCacheForTests();
            const panel = buildPolyreplPanelModel(fakeApi(), { projectRoot: project });
            expect(findPanelRow(panel, "status.clm.mode")?.value).toBe("off");
            expect(buildMenu(fakeApi(), project)).toMatch(/CLM mode\s+·\s+off/);
        }
        finally {
            process.chdir(savedCwdNow);
            if (savedAgentDir === undefined)
                delete process.env.PI_CODING_AGENT_DIR;
            else
                process.env.PI_CODING_AGENT_DIR = savedAgentDir;
            resetClmProviderCacheForTests();
            fs.rmSync(project, { recursive: true, force: true });
            fs.rmSync(elsewhere, { recursive: true, force: true });
            fs.rmSync(emptyAgent, { recursive: true, force: true });
        }
    });
});
describe("RF-CLM-STATUS-04: raw absence means the documented default", () => {
    it("RF-CLM-STATUS-04: state file without the key reports ON", () => {
        writeFlag(root, undefined);
        expect(recallClmActive(root)).toBe("on");
    });
});
describe("RF-CLM-FLAG-ROOT-01: corrupt flag files stay observable", () => {
    it("RF-CLM-FLAG-ROOT-01: an unparsable state file warns instead of failing silently", () => {
        fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
        fs.writeFileSync(path.join(root, ".agent", "polyrepl-state.json"), "{bad", "utf8");
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        try {
            detectClmProviderWithRegistry([], root);
            expect(warn).toHaveBeenCalled();
        }
        finally {
            warn.mockRestore();
        }
    });
});
describe("RF-CLM-DEBUG-05: persisted debug mode enables the debug channel", () => {
    it("RF-CLM-DEBUG-05: /polyrepl clm debug is observed without an env var", () => {
        rememberClmActive("debug", root);
        setSessionClmProvider(resolveClmProvider({ env: {} }));
        expect(isClmDebug(undefined, root)).toBe(true);
    });
});
describe("RF-CLM-DETECT-06: argv reaches the registered detection path", () => {
    it("RF-CLM-DETECT-06: an -e pi-clm spec is a detection signal", () => {
        const r = detectClmProviderWithRegistry([], root, ["-e", "npm:@lolipopshock/pi-clm@1.2.3"]);
        expect(r.reason).toContain("command line");
        expect(r.owner).toBe("pi-clm");
    });
});
describe("RF-CLM-STD-08: one CLM vocabulary and en-US authored comments", () => {
    it("RF-CLM-STD-08: config and flag share one mode definition", () => {
        expect(CONFIG_MODES).toBe(FLAG_MODES);
        const source = fs.readFileSync(fileURLToPath(new URL("../../../src/clm/live-context-tool.ts", import.meta.url)), "utf8");
        expect(source).not.toMatch(/Passo \d/);
    });
});
describe("RF-CLM-GUARD-07: CLM surface registration is internally guarded", () => {
    it("RF-CLM-GUARD-07: no CLM tools are registered when pi-clm owns the domain", () => {
        process.env.POLYREPL_CLM_PROVIDER = "pi-clm";
        resetClmProviderCacheForTests();
        const tools = [];
        const hooks = [];
        registerClmSurface({
            registerTool: (tool) => tools.push(tool.name),
            registerCommand: () => undefined,
            on: (event) => hooks.push(event),
        });
        expect(tools).toEqual([]);
        expect(hooks).toEqual([]);
    });
});
