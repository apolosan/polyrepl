// tests/unit/libhub-libraries-command.test.ts — RF-1001..RF-1013 (sync install + orientation).
//
// The user order of 2026-09-16 removed the asynchronous design ("Remova a funcionalidade de instalação
// assíncrona pois é complicada e indesejável.") and asked for:
//   0. automatic installation of the report's libraries when the extension is installed — implemented at
//      the FIRST session, because pi exposes no install hook and runs npm with --ignore-scripts;
//   1. `/polyrepl libraries install` — SYNCHRONOUS, the user waits;
//   2. orientation so every polyrepl turn leaves the agent knowing which library to use and how.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as libhubModule from "../../src/repl/libhub-autoinstall.js";
import { handleLibrariesSubcommand, installCommand, INSTALL_TOKEN_ENV, LIBHUB_DIR_REL, LIBHUB_OVERLAY_REL, LIBHUB_READY_REL, libraryGuidanceLines, readLibhubOverlay, runInstallSync, withLibhubOverlay, } from "../../src/repl/libhub-autoinstall.js";
import { polyreplTool } from "../../src/tools/polyrepl.js";
const GATE_OPEN = { PYREPL_LIBHUB_AUTOINSTALL: "1" };
function makeRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "libhub-sync-"));
}
function writeOverlay(root, ready) {
    const overlay = path.join(root, LIBHUB_OVERLAY_REL);
    fs.mkdirSync(path.dirname(overlay), { recursive: true });
    fs.writeFileSync(overlay, "torch\nnumpy\n");
    if (ready)
        fs.writeFileSync(path.join(root, LIBHUB_READY_REL), "2026-09-16T00:00:00Z\n");
    return overlay;
}
const SUMMARY = '{"action":"completed","already_present":["numpy"],"deferred":[],"failed":[],'
    + '"installed":["torch"],"overlay_ready":true}';
describe("synchronous install runner (RF-1001 / RF-1002)", () => {
    let root;
    beforeEach(() => {
        root = makeRoot();
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
    it("RF-1001: prefers uv and falls back to the plain interpreter, always with --install", () => {
        const withUv = installCommand(root, "/pkg/requirements.txt", { which: () => "/usr/bin/uv" });
        expect(withUv.bin).toBe("/usr/bin/uv");
        // The uv path runs the module INSIDE the uv environment (the module then calls
        // `uv pip install --python <sys.executable>`), so the argv carries the run prefix plus the module.
        expect(withUv.args.slice(0, 4)).toEqual(["run", "--no-project", "--with-requirements",
            "/pkg/requirements.txt"]);
        expect(withUv.args.join(" ")).toContain("python -m libhub autoinstall --install");
        expect(withUv.args.join(" ")).toContain(root);
        const withoutUv = installCommand(root, "/pkg/requirements.txt", { which: () => undefined });
        expect(withoutUv.bin).toBe("python3");
        expect(withoutUv.args.join(" ")).toContain("--install");
    });
    it("RF-1001: the runner blocks on the child and parses its JSON summary", () => {
        const spawnSync = vi.fn(() => ({ status: 0, stdout: `noise\n${SUMMARY}\n`, stderr: "" }));
        const out = runInstallSync(root, { spawnSync: spawnSync, which: () => undefined,
            env: GATE_OPEN });
        expect(spawnSync).toHaveBeenCalledTimes(1);
        expect(out.action).toBe("completed");
        expect(out.installed).toEqual(["torch"]);
        expect(out.already_present).toEqual(["numpy"]);
        expect(out.overlay_ready).toBe(true);
    });
    it("RF-1001: a failing child degrades to an error summary instead of throwing", () => {
        const spawnSync = vi.fn(() => ({ status: 1, stdout: "", stderr: "network unreachable" }));
        const out = runInstallSync(root, { spawnSync: spawnSync, env: GATE_OPEN });
        expect(out.action).toBe("error");
        expect(out.message ?? "").toContain("network unreachable");
        expect(out.message?.length ?? 0).toBeLessThanOrEqual(400);
    });
    it("RF-1003: the gates refuse before any child process is created", () => {
        const spawnSync = vi.fn(() => ({ status: 0, stdout: SUMMARY, stderr: "" }));
        for (const env of [{ PYREPL_LIBHUB_AUTOINSTALL: "0" }, { PYREPL_LIBHUB_HERMETIC: "1" }]) {
            const out = runInstallSync(root, { spawnSync: spawnSync, env: env });
            expect(["disabled", "hermetic"]).toContain(out.action);
        }
        expect(spawnSync).not.toHaveBeenCalled();
    });
    it("RF-1001: the runner never throws when the spawn itself fails", () => {
        const boom = vi.fn(() => {
            throw new Error("spawn ENOENT");
        });
        let out;
        expect(() => {
            out = runInstallSync(root, { spawnSync: boom, env: GATE_OPEN });
        }).not.toThrow();
        expect(out?.action).toBe("error");
    });
});
describe("the command is the ONLY installation entry point (RF-1004 / RF-1010)", () => {
    let root;
    beforeEach(() => (root = makeRoot()));
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
    it("RF-1004: no automatic or session-time installation API survives", () => {
        for (const gone of ["installLibrariesOnFirstSession", "librariesInstalled", "markLibrariesInstalled",
            "LIBHUB_SENTINEL_REL"]) {
            expect(Object.keys(libhubModule)).not.toContain(gone);
        }
    });
    it("RF-1010: the child receives the internal token so a bare CLI call cannot install", () => {
        const { bin, args } = installCommand(root, "/pkg/requirements.txt", { which: () => undefined });
        expect(bin).toBe("python3");
        expect(args.join(" ")).toContain("--install");
        const spawnSync = vi.fn((_bin, _args, _opts) => ({ status: 0, stdout: SUMMARY, stderr: "" }));
        runInstallSync(root, { spawnSync: spawnSync, which: () => undefined, env: GATE_OPEN });
        const opts = spawnSync.mock.calls[0]?.[2];
        expect(opts?.env[INSTALL_TOKEN_ENV]).toBeTruthy();
    });
    it("RF-1004: the extension lifecycle never reaches an installation entry point", () => {
        const source = fs.readFileSync(path.resolve("src/index.ts"), "utf8");
        expect(source).not.toContain("installLibrariesOnFirstSession");
        expect(source).not.toMatch(/\b(runInstallSync|runInstallStreaming)\s*\(/);
        const start = source.indexOf('pi.on("session_start"');
        const end = source.indexOf('pi.on("session_shutdown"');
        const lifecycle = source.slice(start, end).replace(/\/\/.*$/gm, ""); // code only, comments stripped
        expect(lifecycle).not.toMatch(/libraries|install/i);
    });
});
describe("overlay persistence (RF-1005)", () => {
    let root;
    beforeEach(() => (root = makeRoot()));
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
    it("RF-1005: only a verified overlay is appended to the uv boot args", () => {
        const base = ["run", "--no-project", "--with-requirements", "/pkg/requirements.txt", "python"];
        expect(withLibhubOverlay(base, root)).toEqual(base);
        const overlay = writeOverlay(root, false);
        expect(readLibhubOverlay(root)).toBeUndefined();
        expect(withLibhubOverlay(base, root)).toEqual(base);
        fs.writeFileSync(path.join(root, LIBHUB_READY_REL), "now\n");
        expect(withLibhubOverlay(base, root)).toEqual([...base, "--with-requirements", overlay]);
        expect(base).toHaveLength(5);
    });
    it("RF-1005: a missing project root degrades to the base args", () => {
        expect(withLibhubOverlay(["python"], path.join(root, "nope"))).toEqual(["python"]);
    });
});
describe("/polyrepl libraries command (RF-1002 / RF-1003)", () => {
    let root;
    beforeEach(() => (root = makeRoot()));
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
    it("RF-1002: `install` runs synchronously and reports what happened", async () => {
        const spawnSync = vi.fn(() => ({ status: 0, stdout: SUMMARY, stderr: "" }));
        const out = await handleLibrariesSubcommand(["install"], { projectRoot: root, env: GATE_OPEN,
            spawnSync: spawnSync });
        expect(out.changed).toBe(true);
        expect(spawnSync).toHaveBeenCalledTimes(1);
        expect(out.message ?? "").toContain("torch");
    });
    it("RF-1003: `status` renders counts and readiness without installing", async () => {
        const spawnSync = vi.fn(() => ({ status: 0, stdout: SUMMARY, stderr: "" }));
        const state = path.join(root, LIBHUB_DIR_REL, "autoinstall.json");
        fs.mkdirSync(path.dirname(state), { recursive: true });
        fs.writeFileSync(state, JSON.stringify({ v: 1, ts: "2026-09-16T00:00:00Z", interpreter: "/py",
            packages: { torch: { pip: "torch", import: "torch", status: "installed", attempts: 1, version: "" },
                sympy: { pip: "sympy", import: "sympy", status: "failed", attempts: 2, version: "" } } }));
        const out = await handleLibrariesSubcommand(["status"], { projectRoot: root, env: GATE_OPEN,
            spawnSync: spawnSync });
        expect(out.changed).toBe(false);
        expect(out.message ?? "").toContain("installed");
        expect(out.message ?? "").toContain("2");
        expect(spawnSync).not.toHaveBeenCalled();
    });
    it("RF-1009: `install` streams NDJSON events to the footer while the user waits", async () => {
        const events = [];
        const lines = [
            JSON.stringify({ event: "plan", total: 2, missing: 2 }) + "\n",
            JSON.stringify({ event: "package", pip: "torch", status: "installing", total: 2 }) + "\n",
            JSON.stringify({ event: "package", pip: "torch", status: "installed", done: 1, total: 2 }) + "\n",
            JSON.stringify({ ...JSON.parse(SUMMARY), event: "done" }) + "\n",
        ];
        const spawnStream = vi.fn(() => {
            const handlers = {};
            const fake = {
                stdout: { on: (_e, cb) => { for (const l of lines)
                        cb(l); } },
                on: (e, cb) => { handlers[e] = cb; return fake; },
                kill: vi.fn(),
            };
            setTimeout(() => handlers.close?.(0), 0);
            return fake;
        });
        const out = await handleLibrariesSubcommand(["install"], { projectRoot: root, env: GATE_OPEN,
            onEvent: (e) => events.push(e), spawnStream: spawnStream });
        expect(events.map((e) => e.event)).toEqual(["plan", "package", "package", "done"]);
        expect(out.changed).toBe(true);
        expect(out.message).toContain("torch");
    });
    it("RF-1003: an unknown action returns usage instead of failing", async () => {
        const out = await handleLibrariesSubcommand(["nonsense"], { projectRoot: root, env: GATE_OPEN });
        expect(out.changed).toBe(false);
        expect(out.message).toMatch(/install|status/);
    });
});
describe("agent orientation (RF-1011..RF-1013)", () => {
    it("RF-1012: the guidance lines map each library to a terse role", () => {
        const lines = libraryGuidanceLines();
        const text = lines.join("\n");
        for (const name of ["numpy", "scipy", "pandas", "scikit-learn", "torch", "sympy", "numba",
            "langgraph", "keras", "tensorflow", "matplotlib"]) {
            expect(text).toContain(`${name}=`);
        }
        expect(lines.length).toBeLessThanOrEqual(13);
    });
    it("RF-1012: the polyrepl tool tells the agent to consult helpers.libs", () => {
        const text = [polyreplTool.description, ...polyreplTool.promptGuidelines].join("\n");
        expect(text).toContain("helpers.libs.route");
        expect(text).toContain("helpers.libs.guide");
        expect(text).toContain("docs/LIBRARIES_REPORT.md");
    });
    it("RF-1012: the orientation mentions the helper-first rule for tabular work", () => {
        const text = libraryGuidanceLines().join("\n");
        expect(text).toMatch(/helpers\.(df|duck|stats)/);
    });
});
