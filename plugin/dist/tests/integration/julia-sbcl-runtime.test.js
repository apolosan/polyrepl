// Runtime bridge probes execute real interpreters; deliberately no skips.
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");
const JULIA_PROJECT = resolve(ROOT, "src/julia");
describe("Julia REPL bridge runtime (RF-JR-29..40)", () => {
    it("RF-JR-29: bridge and helpers exist", () => {
        expect(existsSync(resolve(ROOT, "src/julia/bridge.jl"))).toBe(true);
        expect(existsSync(resolve(ROOT, "src/julia/helpers.jl"))).toBe(true);
    });
    it("RF-JR-30: installed Julia version is callable", () => {
        const result = spawnSync(process.env.POLYREPL_JULIA ?? "julia", ["--version"], { encoding: "utf8", timeout: 30_000 });
        expect(result.error?.message).toBeUndefined();
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toMatch(/julia version/i);
    });
    it("RF-JR-31: bridge evaluates expressions and emits a valid frame", () => {
        const result = spawnSync(process.env.POLYREPL_JULIA ?? "julia", ["--project=" + JULIA_PROJECT, "--startup-file=no", resolve(ROOT, "src/julia/bridge.jl")], { input: "deadbeef 1+1\n", encoding: "utf8", timeout: 120_000 });
        expect(result.error?.message).toBeUndefined();
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toMatch(/<<JULIAREPL:deadbeef:OK:2>>/);
    });
    it("RF-JR-32: bridge reports evaluation exceptions without hanging", () => {
        const result = spawnSync(process.env.POLYREPL_JULIA ?? "julia", ["--project=" + JULIA_PROJECT, "--startup-file=no", resolve(ROOT, "src/julia/bridge.jl")], { input: 'deadbeef error("bridge-probe")\n', encoding: "utf8", timeout: 120_000 });
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toMatch(/<<JULIAREPL:deadbeef:ERR:.*bridge-probe.*>>/);
    });
});
describe("SBCL REPL bridge runtime (RF-LP-29..40)", () => {
    it("RF-LP-29: bridge and helpers exist", () => {
        expect(existsSync(resolve(ROOT, "src/sbcl/bridge.lisp"))).toBe(true);
        expect(existsSync(resolve(ROOT, "src/sbcl/helpers.lisp"))).toBe(true);
    });
    it("RF-LP-30: installed SBCL version is callable", () => {
        const result = spawnSync(process.env.POLYREPL_SBCL ?? "sbcl", ["--version"], { encoding: "utf8", timeout: 30_000 });
        expect(result.error?.message).toBeUndefined();
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toMatch(/SBCL/i);
    });
    it("RF-LP-31: bridge evaluates an expression and emits a valid frame", () => {
        const result = spawnSync(process.env.POLYREPL_SBCL ?? "sbcl", ["--noinform", "--disable-ldb", "--script", resolve(ROOT, "src/sbcl/bridge.lisp")], { input: "abcdef00 (+ 1 2 3)\n", encoding: "utf8", timeout: 30_000 });
        expect(result.error?.message).toBeUndefined();
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toMatch(/<<LISPREPL:abcdef00:OK:6>>/);
    });
    it("RF-LP-32: bridge reports evaluation exceptions without hanging", () => {
        const result = spawnSync(process.env.POLYREPL_SBCL ?? "sbcl", ["--noinform", "--disable-ldb", "--script", resolve(ROOT, "src/sbcl/bridge.lisp")], { input: 'abcdef00 (error "bridge-probe")\n', encoding: "utf8", timeout: 30_000 });
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toMatch(/<<LISPREPL:abcdef00:ERR:.*bridge-probe.*>>/);
    });
});
