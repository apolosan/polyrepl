// RF-96: backend envLine() must emit "polyrepl=<version>" — NOT "luarepl=" or "pyrepl=".
// The interface field is renamed from `luarepl:` to `polyrepl:` (single canonical key).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { LuaBackend } from "../../src/repl/backend-lua.js";
import { PythonBackend } from "../../src/repl/backend-python.js";
import { getPolyreplVersion } from "../../src/version.js";
describe("RF-96: backend envLine key is the canonical 'polyrepl'", () => {
    it("RF-96: LuaBackend.envLine emits polyrepl=<version>, NOT luarepl=", () => {
        const v = getPolyreplVersion();
        const line = new LuaBackend().envLine({
            version: "Lua 5.5",
            bin: "lua5.5",
            polyrepl: v,
        });
        expect(line).toContain(`polyrepl=${v}`);
        expect(line).not.toMatch(/\bluarepl=/);
    });
    it("RF-96: PythonBackend.envLine emits polyrepl=<version>, NOT pyrepl= or luarepl=", () => {
        const v = getPolyreplVersion();
        const line = new PythonBackend().envLine({
            version: "3.14",
            bin: "python3.14",
            polyrepl: v,
            kernel: "7.3.0",
            jc: "8.9.1",
            zmq: "27.2.0",
        });
        expect(line).toContain(`polyrepl=${v}`);
        expect(line).not.toMatch(/\bluarepl=/);
        expect(line).not.toMatch(/\bpyrepl=/);
    });
    it("RF-96: envLine version comes from package.json (tested via getter, never a hardcoded literal)", () => {
        const v = getPolyreplVersion();
        // Dynamic by design: the assertion reads package.json so a version bump
        // (e.g. 0.7.0 -> 0.7.1) never breaks this test again.
        const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
        expect(v).toBe(pkg.version);
    });
});
