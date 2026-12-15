// RF-330-PANEL-1..5 / RNF-330-PANEL-1,8 — the `/polyrepl` panel MODEL layer.
//
// The panel mirrors the `/clm` panel: a pure, side-effect-free view model built
// from LIVE state (never a cached snapshot), rendered by PolyreplPanel.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { POLYREPL_PANEL_TABS, buildPolyreplPanelModel, findPanelRow, pageOf, } from "../../src/tools/polyrepl-panel.js";
import { buildMenu } from "../../src/tools/builtin-toggle.js";
import { DEFAULT_REPL } from "../../src/tools/repl-toggle.js";
import { POLYREPL_VERSION, rememberLanguage, resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { rememberLocale, resetLiveLocaleForTests } from "../../src/i18n/index.js";
import { MIN_SAMPLES_KEY, TOP_K_KEY, rememberLearningActive, rememberLearningKnob, rememberLearningMode, } from "../../src/repl/learning-flag.js";
function makeApi(opts) {
    const active = opts?.active ?? ["read", "bash", "edit", "polyrepl", "mcp_outro", "ext_other"];
    const all = active.map((name) => ({
        name,
        sourceInfo: {
            source: name === "polyrepl" || name === "ext_other" || name.startsWith("ext_")
                ? "extension"
                : name.startsWith("mcp")
                    ? "mcp"
                    : "builtin",
        },
    }));
    return {
        getActiveTools: vi.fn(() => [...active]),
        getAllTools: vi.fn(() => all),
        setActiveTools: vi.fn(),
        notify: vi.fn(),
    };
}
let tmpDir;
let originalCwd;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-panel-model-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    resetLiveLocaleForTests();
    resetLiveLanguageForTests();
    delete process.env.POLYREPL_JEV_ALL;
});
afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLocaleForTests();
    resetLiveLanguageForTests();
    delete process.env.POLYREPL_JEV_ALL;
});
function statePath() {
    return path.join(tmpDir, ".agent", "polyrepl-state.json");
}
function readState() {
    if (!fs.existsSync(statePath()))
        return {};
    return JSON.parse(fs.readFileSync(statePath(), "utf8"));
}
describe("RF-330-PANEL-1: four-page shape mirrors the /clm panel", () => {
    it("RF-330-PANEL-1: exposes the clm-parity tabs in a stable order", () => {
        const model = buildPolyreplPanelModel(makeApi());
        expect([...model.tabs]).toEqual(["status", "commands", "toggles", "settings"]);
        expect(POLYREPL_PANEL_TABS.length).toBe(4);
        expect(model.pages.map((p) => p.id)).toEqual([...model.tabs]);
    });
    it("RF-330-PANEL-1: carries the title and the live polyrepl version for the frame header", () => {
        const model = buildPolyreplPanelModel(makeApi());
        expect(model.title.length).toBeGreaterThan(0);
        expect(model.title).not.toContain("[");
        expect(model.version).toBe(POLYREPL_VERSION);
    });
    it("RF-330-PANEL-1: every page has a non-empty localized heading and at least one row", () => {
        for (const page of buildPolyreplPanelModel(makeApi()).pages) {
            expect(page.heading.length, `empty heading for ${page.id}`).toBeGreaterThan(0);
            expect(page.rows.length, `empty page ${page.id}`).toBeGreaterThan(0);
        }
    });
});
describe("RF-330-PANEL-2: live status readouts", () => {
    it("RF-330-PANEL-2: status page mirrors the REPL backend hint written by /polyrepl <lang> on", () => {
        rememberLanguage("lua", tmpDir);
        const model = buildPolyreplPanelModel(makeApi());
        expect(findPanelRow(model, "status.repl")?.value).toBe("lua");
        rememberLanguage("js", tmpDir);
        expect(findPanelRow(buildPolyreplPanelModel(makeApi()), "status.repl")?.value).toBe("js");
    });
    it("RF-330-PANEL-2: status page reports the polyrepl tool on/off from the live active set", () => {
        const on = buildPolyreplPanelModel(makeApi({ active: ["read", "polyrepl"] }));
        expect(findPanelRow(on, "status.tool")?.value).toMatch(/✓/);
        const off = buildPolyreplPanelModel(makeApi({ active: ["read", "bash"] }));
        expect(findPanelRow(off, "status.tool")?.value).toMatch(/✗/);
    });
    it("RF-330-PANEL-2: status page reports the learner state and both knobs", () => {
        const shipped = buildPolyreplPanelModel(makeApi());
        expect(findPanelRow(shipped, "status.learning")?.value).toMatch(/✓/);
        rememberLearningActive(false, tmpDir);
        const off = buildPolyreplPanelModel(makeApi());
        expect(findPanelRow(off, "status.learning")?.value).toMatch(/✗/);
        rememberLearningActive(true, tmpDir);
        rememberLearningKnob(TOP_K_KEY, 5, tmpDir);
        rememberLearningKnob(MIN_SAMPLES_KEY, 40, tmpDir);
        const on = buildPolyreplPanelModel(makeApi());
        expect(findPanelRow(on, "status.learning")?.value).toMatch(/✓/);
        expect(findPanelRow(on, "status.learning.topk")?.value).toBe("5");
        expect(findPanelRow(on, "status.learning.minsamples")?.value).toBe("40");
    });
    it("RF-330-PANEL-2: status page counts builtin/extension tools from the live api", () => {
        const model = buildPolyreplPanelModel(makeApi({ active: ["read", "bash", "grep", "polyrepl", "ext_a", "ext_b"] }));
        expect(findPanelRow(model, "status.builtins")?.value).toBe("3/3");
        expect(findPanelRow(model, "status.extensions")?.value).toBe("2/2");
        const partial = buildPolyreplPanelModel(makeApi({ active: ["read", "polyrepl", "ext_a", "ext_b"] }));
        expect(findPanelRow(partial, "status.builtins")?.value).toBe("1/1");
    });
    it("RF-330-PANEL-2: status page reports the active UI locale and follows a locale switch", () => {
        expect(findPanelRow(buildPolyreplPanelModel(makeApi()), "status.locale")?.value).toBe("en-us");
        rememberLocale("pt-br", tmpDir);
        expect(findPanelRow(buildPolyreplPanelModel(makeApi()), "status.locale")?.value).toBe("pt-br");
    });
});
describe("RF-330-PANEL-3: toggles page", () => {
    it("RF-330-PANEL-3: exposes exactly the five switchable rows with their on-state", () => {
        const page = pageOf(buildPolyreplPanelModel(makeApi()), "toggles");
        const ids = page.rows.map((r) => r.id);
        expect(ids).toEqual([
            "toggle.builtin",
            "toggle.extension",
            "toggle.learning",
            "toggle.repl",
            "toggle.locale",
        ]);
        for (const row of page.rows) {
            expect(["toggle", "cycle"]).toContain(row.kind);
            expect(row.value.length).toBeGreaterThan(0);
        }
    });
    it("RF-330-PANEL-3: toggle on-state reflects the live active set and the learner flag", () => {
        rememberLearningActive(true, tmpDir);
        const model = buildPolyreplPanelModel(makeApi({ active: ["polyrepl", "ext_a"] }));
        expect(findPanelRow(model, "toggle.builtin")?.on).toBe(false);
        expect(findPanelRow(model, "toggle.extension")?.on).toBe(true);
        expect(findPanelRow(model, "toggle.learning")?.on).toBe(true);
    });
    it("RF-330-PANEL-3: the repl and locale rows are cycles carrying their choice lists", () => {
        const model = buildPolyreplPanelModel(makeApi());
        const repl = findPanelRow(model, "toggle.repl");
        expect(repl?.kind).toBe("cycle");
        expect([...(repl?.choices ?? [])]).toEqual(["lua", "python", "js", "julia", "lisp", "shell"]);
        expect(repl?.value).toBe(DEFAULT_REPL);
        const locale = findPanelRow(model, "toggle.locale");
        expect(locale?.kind).toBe("cycle");
        expect([...(locale?.choices ?? [])]).toEqual(["en-us", "pt-br"]);
    });
});
describe("RF-330-PANEL-4: commands page mirrors the text menu (parity guard)", () => {
    it("RF-330-PANEL-4: lists exactly the /polyrepl tokens the text menu lists", () => {
        const api = makeApi();
        const menuTokens = new Set(
        // The token charset includes uppercase: the onlyTool subdomain (RF-1101) is
        // camelCase, and the panel derives its token from the first whitespace-
        // delimited word of the same catalog string.
        [...buildMenu(api).matchAll(/^\s*\[ \]\s*\/polyrepl ([A-Za-z0-9.-]+)/gm)].map((m) => m[1]));
        const panelTokens = new Set(pageOf(buildPolyreplPanelModel(api), "commands")
            .rows.filter((r) => r.kind === "command")
            .map((r) => r.token));
        expect([...panelTokens].sort()).toEqual([...menuTokens].sort());
    });
    it("RF-330-PANEL-4: each command row keeps the `/polyrepl <token> — <detail>` shape (no checkbox prefix)", () => {
        const rows = pageOf(buildPolyreplPanelModel(makeApi()), "commands").rows;
        expect(rows.length).toBeGreaterThanOrEqual(11);
        for (const row of rows) {
            expect(row.token, `missing token for ${row.id}`).toBeTruthy();
            expect(row.detail && row.detail.length, `missing detail for ${row.id}`).toBeGreaterThan(10);
        }
    });
    it("RF-330-PANEL-4: the learning knobs line is listed too (it is part of the text menu)", () => {
        const rows = pageOf(buildPolyreplPanelModel(makeApi()), "commands").rows;
        expect(rows.some((r) => r.id === "cmd.learning.knobs")).toBe(true);
    });
});
describe("RF-330-PANEL-5: settings page knobs", () => {
    it("RF-330-PANEL-5: exposes top-k and min-samples knobs with their documented bounds", () => {
        const model = buildPolyreplPanelModel(makeApi());
        const topK = findPanelRow(model, "knob.learning.topk");
        expect(topK?.kind).toBe("knob");
        expect([topK?.min, topK?.max]).toEqual([1, 7]);
        expect(topK?.value).toBe("3");
        const minSamples = findPanelRow(model, "knob.learning.minsamples");
        expect(minSamples?.kind).toBe("knob");
        expect([minSamples?.min, minSamples?.max]).toEqual([5, 500]);
        expect(minSamples?.value).toBe("20");
    });
    it("RF-330-PANEL-5: reflects persisted knob overrides instead of the defaults", () => {
        rememberLearningKnob(TOP_K_KEY, 7, tmpDir);
        rememberLearningKnob(MIN_SAMPLES_KEY, 500, tmpDir);
        const model = buildPolyreplPanelModel(makeApi());
        expect(findPanelRow(model, "knob.learning.topk")?.value).toBe("7");
        expect(findPanelRow(model, "knob.learning.minsamples")?.value).toBe("500");
    });
    it("RF-330-PANEL-5: exposes the ranking mode as a cycle with the persisted value", () => {
        const def = findPanelRow(buildPolyreplPanelModel(makeApi()), "knob.learning.mode");
        expect(def?.kind).toBe("cycle");
        expect([...(def?.choices ?? [])]).toEqual(["knn", "xmeans"]);
        rememberLearningMode("knn", tmpDir);
        expect(findPanelRow(buildPolyreplPanelModel(makeApi()), "knob.learning.mode")?.value).toBe("knn");
    });
});
describe("RNF-330-PANEL-1: building the model is side-effect free (RF-906 parity)", () => {
    it("RNF-330-PANEL-1: never calls setActiveTools nor notify", () => {
        const api = makeApi();
        buildPolyreplPanelModel(api);
        expect(api.setActiveTools).not.toHaveBeenCalled();
        expect(api.notify).not.toHaveBeenCalled();
    });
    it("RNF-330-PANEL-1: leaves .agent/polyrepl-state.json byte-identical", () => {
        rememberLanguage("python", tmpDir);
        rememberLearningActive(false, tmpDir);
        const before = fs.readFileSync(statePath(), "utf8");
        buildPolyreplPanelModel(makeApi());
        expect(fs.readFileSync(statePath(), "utf8")).toBe(before);
    });
    it("RNF-330-PANEL-1: is idempotent — two builds deep-equal and the state file is untouched", () => {
        rememberLearningActive(true, tmpDir);
        const api = makeApi();
        const first = buildPolyreplPanelModel(api);
        const second = buildPolyreplPanelModel(api);
        expect(second).toEqual(first);
        expect(Object.keys(readState()).sort()).toEqual(["__polyrepl_learning_active__"]);
    });
});
describe("RF-330-PANEL-2: robustness and localization", () => {
    it("RF-330-PANEL-2: renders defaults (no throw) when .agent/polyrepl-state.json is corrupt", () => {
        fs.mkdirSync(path.join(tmpDir, ".agent"), { recursive: true });
        fs.writeFileSync(statePath(), "{ not json");
        const model = buildPolyreplPanelModel(makeApi());
        expect(findPanelRow(model, "status.repl")?.value).toBe(DEFAULT_REPL);
        expect(findPanelRow(model, "status.locale")?.value).toBe("en-us");
    });
    it("RNF-330-PANEL-8: pt-br model has no [key] fallback and uses translated labels", () => {
        rememberLocale("pt-br", tmpDir);
        const model = buildPolyreplPanelModel(makeApi());
        const flat = JSON.stringify(model);
        expect(flat).not.toContain('"[');
        expect(flat).not.toMatch(/\[panel\./);
        expect(findPanelRow(model, "status.locale")?.label).toMatch(/Idioma/i);
        expect(pageOf(model, "commands").heading).toMatch(/Comandos/i);
    });
    it("RNF-330-PANEL-8: no absolute filesystem path leaks into the model (RNF-628 parity)", () => {
        const model = buildPolyreplPanelModel(makeApi());
        expect(JSON.stringify(model)).not.toContain(tmpDir);
        expect(JSON.stringify(model)).not.toMatch(/\/(home|tmp|root|Users)\//);
    });
    it("RF-330-PANEL-3: row ids are unique per page (key dispatch must be unambiguous)", () => {
        const model = buildPolyreplPanelModel(makeApi());
        for (const page of model.pages) {
            const ids = page.rows.map((r) => r.id);
            expect(new Set(ids).size, `duplicate ids on ${page.id}`).toBe(ids.length);
        }
    });
    it("RF-330-PANEL-3: findPanelRow resolves across pages and returns undefined for unknown ids", () => {
        const model = buildPolyreplPanelModel(makeApi());
        expect(findPanelRow(model, "toggle.learning")?.id).toBe("toggle.learning");
        expect(findPanelRow(model, "knob.learning.topk")?.id).toBe("knob.learning.topk");
        expect(findPanelRow(model, "nope")).toBeUndefined();
    });
});
