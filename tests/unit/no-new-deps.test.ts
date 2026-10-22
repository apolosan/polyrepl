// RNF-809: zero new runtime dependencies — package.json deps unchanged.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PKG = new URL("../../package.json", import.meta.url).pathname;

describe("no new runtime deps (RNF-809)", () => {
  it("RNF-809: package.json has NO npm dependency on 'jsrepl' (zero new deps)", () => {
    const pkg = JSON.parse(readFileSync(PKG, "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const all = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    // JSREPL uses ONLY Node stdlib (node:vm, node:child_process, node:fs) +
    // existing deps. No npm package should be added for JS support.
    expect(all["jsrepl"]).toBeUndefined();
    expect(all["ijavascript"]).toBeUndefined();
    expect(all["ts-node"]).toBeUndefined();
  });

  it("RNF-809: @sinclair/typebox stays host-provided (peerDependencies only, no dependencies entry)", () => {
    const pkg = JSON.parse(readFileSync(PKG, "utf8")) as {
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(pkg.peerDependencies?.["@sinclair/typebox"]).toBe("*");
    expect(pkg.dependencies?.["@sinclair/typebox"]).toBeUndefined();
    expect(pkg.devDependencies?.["@sinclair/typebox"]).toBe("*");
  });
});
