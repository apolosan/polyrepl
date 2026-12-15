import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { luareplTool } from "../../src/tools/luarepl.js";
// RF-41 + RF-44: agent discoverability + per-category segmentation of the helper library.
const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, "../..");
const helpersDir = path.join(projectRoot, "src", "lua", "helpers");
const CATEGORIES = ["framework", "sh", "fs", "json", "text", "web", "state", "time", "path", "vcs", "proc"];
describe("helpers discoverability (RF-41, RF-44)", () => {
    it("RF-41: the luarepl tool description announces the helper library", () => {
        expect(luareplTool.description).toMatch(/helpers/i);
    });
    it("RF-41: promptGuidelines instruct helper-first usage with concrete helper examples", () => {
        const joined = luareplTool.promptGuidelines?.join("\n") ?? "";
        expect(joined).toMatch(/helpers\./);
        expect(joined).toMatch(/fs\.|web\.|state\./);
    });
    it("RF-41: docs/HELPERS.md exists and enumerates every built-in pack", () => {
        const doc = fs.readFileSync(path.join(projectRoot, "docs", "HELPERS.md"), "utf8");
        for (const pack of ["fs", "sh", "json", "web", "text", "state", "time", "path", "vcs", "proc"]) {
            expect(doc).toContain(`\`${pack}\``);
        }
    });
    it("RF-44: every helper category lives in its own file under src/lua/helpers/", () => {
        for (const cat of CATEGORIES) {
            expect(fs.existsSync(path.join(helpersDir, `${cat}.lua`))).toBe(true);
        }
        const loader = fs.readFileSync(path.join(projectRoot, "src", "lua", "helpers.lua"), "utf8");
        expect(loader).toMatch(/local order = /);
        for (const cat of CATEGORIES) {
            expect(loader).toContain(`"${cat}"`);
        }
    });
    it("RF-44: category files do not leak registrations of other packs", () => {
        for (const cat of CATEGORIES) {
            if (cat === "framework")
                continue; // registry itself lives here
            const src = fs.readFileSync(path.join(helpersDir, `${cat}.lua`), "utf8");
            for (const other of CATEGORIES) {
                if (other === cat || other === "framework")
                    continue;
                expect(src).not.toContain(`helpers.def("${other}"`);
            }
        }
    });
    it("RF-41: the framework exposes the self-knowledge API (list/help/search/register/call)", () => {
        const src = fs.readFileSync(path.join(helpersDir, "framework.lua"), "utf8");
        for (const fn of ["helpers.list", "helpers.help", "helpers.search", "helpers.register", "helpers.call"]) {
            expect(src).toContain(fn);
        }
    });
});
