// RF-JR-29..40 / RF-LP-29..40: bridge files and loader contracts.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");
describe("Julia bridge presence (RF-JR-29)", () => {
    it("RF-JR-29: bridge.jl exists", () => {
        expect(existsSync(join(ROOT, "src/julia/bridge.jl"))).toBe(true);
    });
    it("RF-JR-30: helpers.jl exists", () => {
        expect(existsSync(join(ROOT, "src/julia/helpers.jl"))).toBe(true);
    });
    it("RF-JR-31: bridge emits success/error sentinel kinds", () => {
        const src = readFileSync(join(ROOT, "src/julia/bridge.jl"), "utf8");
        expect(src).toContain("JULIAREPL");
        expect(src).toContain("kind, result = __polyrepl_eval");
        expect(src).toContain('"OK"');
        expect(src).toContain('"ERR"');
    });
    it("RF-JR-32: bridge explicitly includes its helper file", () => {
        const src = readFileSync(join(ROOT, "src/julia/bridge.jl"), "utf8");
        expect(src).toContain("include(helpers_path)");
        expect(src).toContain('joinpath(@__DIR__, "helpers.jl")');
    });
    it("RF-JR-33: build copies bridge, helpers and Project.toml to dist/julia", () => {
        expect(existsSync(join(ROOT, "dist/julia/bridge.jl"))).toBe(true);
        expect(existsSync(join(ROOT, "dist/julia/helpers.jl"))).toBe(true);
        expect(existsSync(join(ROOT, "dist/julia/Project.toml"))).toBe(true);
    });
});
describe("SBCL bridge presence (RF-LP-29)", () => {
    it("RF-LP-29: bridge.lisp exists", () => {
        expect(existsSync(join(ROOT, "src/sbcl/bridge.lisp"))).toBe(true);
    });
    it("RF-LP-30: helpers.lisp exists", () => {
        expect(existsSync(join(ROOT, "src/sbcl/helpers.lisp"))).toBe(true);
    });
    it("RF-LP-31: bridge emits success/error sentinel kinds", () => {
        const src = readFileSync(join(ROOT, "src/sbcl/bridge.lisp"), "utf8");
        expect(src).toContain("LISPREPL");
        expect(src).toContain('emit nonce "ERR"');
        expect(src).toContain('emit nonce "OK"');
        expect(src).toContain("read-line-or-nil");
    });
    it("RF-LP-32: bridge loads helpers from the script directory", () => {
        const src = readFileSync(join(ROOT, "src/sbcl/bridge.lisp"), "utf8");
        expect(src).toContain("defun load-helpers");
        expect(src).toContain("(load helper-path");
    });
    it("RF-LP-33: build copies bridge.lisp and helpers.lisp to dist/sbcl", () => {
        expect(existsSync(join(ROOT, "dist/sbcl/bridge.lisp"))).toBe(true);
        expect(existsSync(join(ROOT, "dist/sbcl/helpers.lisp"))).toBe(true);
    });
});
