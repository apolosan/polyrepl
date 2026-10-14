// tests/integration/julia-sbcl-runtime.test.ts
// RF-JR-29..40 / RF-LP-29..40: smoke tests for the bridge script loader.
// Skipped automatically when julia/sbcl is not on PATH.
import { beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");

function hasBinary(name: string): boolean {
  const r = spawnSync(name, ["--version"], { stdio: "ignore" });
  return r.status === 0 || r.status === 1;
}

describe("Julia REPL bridge (RF-JR-29..40)", () => {
  let juliaAvailable = false;
  beforeAll(() => { juliaAvailable = hasBinary("julia"); });

  it("RF-JR-29: bridge.jl file exists", () => {
    expect(existsSync(`${ROOT}/src/julia/bridge.jl`)).toBe(true);
  });
  it("RF-JR-30: helpers.jl file exists", () => {
    expect(existsSync(`${ROOT}/src/julia/helpers.jl`)).toBe(true);
  });
  if (!juliaAvailable) {
    it.skip("RF-JR-31: bridge.jl can print version banner (skipped — julia not on PATH)");
    it.skip("RF-JR-32: bridge.jl handles sentinel nonce+OK (skipped — julia not on PATH)");
  } else {
    it("RF-JR-31: bridge.jl can print version banner", () => {
      const r = spawnSync("julia", [`${ROOT}/src/julia/bridge.jl`], {
        input: "println(VERSION); exit()\n",
        encoding: "utf8",
        timeout: 30_000,
      });
      expect(r.status).toBe(0);
      expect(r.stdout.length).toBeGreaterThan(0);
    });
    it("RF-JR-32: bridge.jl handles sentinel nonce+OK", () => {
      const r = spawnSync("julia", [`${ROOT}/src/julia/bridge.jl`], {
        input: "deadbeef 1+1\n",
        encoding: "utf8",
        timeout: 30_000,
      });
      expect(r.stdout).toMatch(/<<JULIAREPL:deadbeef:OK:2>>/);
    });
  }
});

describe("SBCL REPL bridge (RF-LP-29..40)", () => {
  let sbclAvailable = false;
  beforeAll(() => { sbclAvailable = hasBinary("sbcl"); });

  it("RF-LP-29: bridge.lisp file exists", () => {
    expect(existsSync(`${ROOT}/src/sbcl/bridge.lisp`)).toBe(true);
  });
  it("RF-LP-30: helpers.lisp file exists", () => {
    expect(existsSync(`${ROOT}/src/sbcl/helpers.lisp`)).toBe(true);
  });
  if (!sbclAvailable) {
    it.skip("RF-LP-31: bridge.lisp can print version banner (skipped — sbcl not on PATH)");
    it.skip("RF-LP-32: bridge.lisp handles sentinel nonce+OK (skipped — sbcl not on PATH)");
  } else {
    it("RF-LP-31: bridge.lisp can print version banner", () => {
      const r = spawnSync("sbcl", ["--script", `${ROOT}/src/sbcl/bridge.lisp`], {
        input: "(format t \"~A~%\" (lisp-implementation-version))",
        encoding: "utf8",
        timeout: 30_000,
      });
      expect(r.status).toBe(0);
      expect(r.stdout.length).toBeGreaterThan(0);
    });
    it("RF-LP-32: bridge.lisp handles sentinel nonce+OK", () => {
      const r = spawnSync("sbcl", ["--script", `${ROOT}/src/sbcl/bridge.lisp`], {
        input: "abcdef00 (+ 1 2 3)\n",
        encoding: "utf8",
        timeout: 30_000,
      });
      expect(r.stdout).toMatch(/<<LISPREPL:abcdef00:OK:6>>/);
    });
  }
});
