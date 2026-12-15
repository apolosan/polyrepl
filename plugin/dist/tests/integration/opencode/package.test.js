// RF-OC-PKG-01..04 (P5): `scripts/build-opencode-plugin.mjs` assembles a self-contained OpenCode plugin
// package (server `.`, `./tui`, `./rpc`) that loads and runs from a directory OUTSIDE the workspace —
// the installed-package test the OpenCode docs require ("test the installed package, not only a
// workspace-linked copy"). Precondition: `bun run build` produced dist/.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rmrf } from "../../helpers/tmpdir.js";
import { rememberLanguage } from "../../../src/tools/polyrepl.js";
import { useReplScriptMode } from "../../helpers/repl-script-mode.js";
const ROOT = path.resolve(__dirname, "../../..");
const SCRIPT = path.join(ROOT, "scripts", "build-opencode-plugin.mjs");
let out = "";
let project = "";
const prevRlm = process.env.LUAREPL_RLM;
beforeAll(() => {
    if (!fs.existsSync(path.join(ROOT, "dist", "opencode", "plugin.js")))
        throw new Error("dist/ is missing: run `bun run build` first");
    out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-oc-pkg-")), "polyrepl");
    project = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-oc-pkg-proj-"));
    useReplScriptMode(project);
    rememberLanguage("js", project);
    execFileSync(process.execPath, [SCRIPT, out], { cwd: ROOT, stdio: "pipe" });
    process.env.LUAREPL_RLM = "0";
}, 120_000);
afterAll(() => {
    rmrf(path.dirname(out));
    rmrf(project);
    if (prevRlm === undefined)
        delete process.env.LUAREPL_RLM;
    else
        process.env.LUAREPL_RLM = prevRlm;
});
const pkgJson = () => JSON.parse(fs.readFileSync(path.join(out, "package.json"), "utf8"));
const load = (sub) => import(pathToFileURL(path.join(out, pkgJson().exports[sub])).href);
describe("RF-OC-PKG: assembled OpenCode plugin package", () => {
    it("RF-OC-PKG-01: package.json is ESM, versioned like the project, and every exported part exists", () => {
        const pkg = pkgJson();
        const root = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
        expect(pkg.type).toBe("module");
        expect(pkg.version).toBe(root.version);
        expect(Object.keys(pkg.exports).sort()).toEqual([".", "./rpc", "./tui"]);
        for (const rel of Object.values(pkg.exports))
            expect(fs.existsSync(path.join(out, rel)), rel).toBe(true);
        expect(pkg.dependencies ?? {}).not.toHaveProperty("@opencode/plugin");
    });
    it("RF-OC-PKG-02: every part loads from outside the workspace (no reach into the repo's node_modules)", async () => {
        expect(path.relative(ROOT, out).startsWith("..")).toBe(true);
        const server = (await load(".")).default;
        const tui = (await load("./tui")).default;
        const rpc = await load("./rpc");
        expect(server.id).toBe("polyrepl");
        expect(typeof server.setup).toBe("function");
        expect(tui.id).toBe("polyrepl.tui");
        expect(rpc.PolyreplRpc.id).toBe("polyrepl");
    });
    it("RF-OC-PKG-03: the installed server part registers polyrepl and runs a real turn", async () => {
        const tools = new Map();
        const ctx = {
            location: { directory: project },
            tool: { transform: async (cb) => { cb({ add: (t) => tools.set(t.name, t) }); return {}; } },
            command: { transform: async (cb) => { cb({ add: () => undefined }); return {}; } },
            session: { synthetic: async () => ({}) },
        };
        const cleanup = await (await load(".")).default.setup(ctx);
        try {
            const r = await tools.get("polyrepl").execute({ code: "console.log('pkg-' + (40 + 2))" }, { sessionID: "ses_pkg", id: "c1", signal: new AbortController().signal });
            expect(String(r.content)).toContain("pkg-42");
        }
        finally {
            await cleanup();
        }
    }, 60_000);
    it("RF-OC-PKG-04: re-running the assembly replaces the previous copy (no stale files survive)", () => {
        const stale = path.join(out, "dist", "stale-marker.js");
        fs.writeFileSync(stale, "export {}\n");
        execFileSync(process.execPath, [SCRIPT, out], { cwd: ROOT, stdio: "pipe" });
        expect(fs.existsSync(stale)).toBe(false);
        expect(fs.existsSync(path.join(out, "dist", "opencode", "plugin.js"))).toBe(true);
    }, 120_000);
});
