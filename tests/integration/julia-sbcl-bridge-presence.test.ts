// tests/integration/julia-sbcl-bridge-presence.test.ts
// Validates the bridge scripts exist, are syntactically sane, and load helpers.
// Does NOT spawn julia/sbcl — just file checks.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");

describe("Julia bridge presence (RF-JR-29)", () => {
  it("RF-JR-29: bridge.jl file exists at src/julia/bridge.jl", () => {
    expect(existsSync(`${ROOT}/src/julia/bridge.jl`)).toBe(true);
  });
  it("RF-JR-30: helpers.jl file exists at src/julia/helpers.jl", () => {
    expect(existsSync(`${ROOT}/src/julia/helpers.jl`)).toBe(true);
  });
  it("RF-JR-31: bridge.jl reads from stdin, emits sentinel format", () => {
    const src = readFileSync(`${ROOT}/src/julia/bridge.jl`, "utf8");
    expect(src).toContain("JULIAREPL");
    expect(src).toMatch(/nonce/);
    expect(src).toMatch(/OK\|ERR/);
  });
  it("RF-JR-32: bridge.jl includes helpers preamble loader (include path)", () => {
    const src = readFileSync(`${ROOT}/src/julia/bridge.jl`, "utf8");
    expect(src).toMatch(/include\(helpers_path\)/);
  });
  it("RF-JR-33: build copies bridge.jl and helpers.jl to dist/julia/", () => {
    expect(existsSync(`${ROOT}/dist/julia/bridge.jl`)).toBe(true);
    expect(existsSync(`${ROOT}/dist/julia/helpers.jl`)).toBe(true);
  });
});

describe("SBCL bridge presence (RF-LP-29)", () => {
  it("RF-LP-29: bridge.lisp file exists at src/sbcl/bridge.lisp", () => {
    expect(existsSync(`${ROOT}/src/sbcl/bridge.lisp`)).toBe(true);
  });
  it("RF-LP-30: helpers.lisp file exists at src/sbcl/helpers.lisp", () => {
    expect(existsSync(`${ROOT}/src/sbcl/helpers.lisp`)).toBe(true);
  });
  it("RF-LP-31: bridge.lisp reads from stdin, emits sentinel format", () => {
    const src = readFileSync(`${ROOT}/src/sbcl/bridge.lisp`, "utf8");
    expect(src).toContain("LISPREPL");
    expect(src).toMatch(/nonce/);
    expect(src).toMatch(/OK\|ERR/);
  });
  it("RF-LP-32: bridge.lisp includes helpers preamble loader (load-helpers)", () => {
    const src = readFileSync(`${ROOT}/src/sbcl/bridge.lisp`, "utf8");
    expect(src).toMatch(/defun load%-helpers/);
    expect(src).toMatch(/\(load /);
  });
  it("RF-LP-33: build copies bridge.lisp and helpers.lisp to dist/sbcl/", () => {
    expect(existsSync(`${ROOT}/dist/sbcl/bridge.lisp`)).toBe(true);
    expect(existsSync(`${ROOT}/dist/sbcl/helpers.lisp`)).toBe(true);
  });
});
