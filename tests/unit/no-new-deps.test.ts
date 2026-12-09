// RNF-809: zero new runtime dependencies — package.json deps unchanged.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";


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

  it("RNF-809: @sinclair/typebox is an installed runtime dependency, not a host-provided peer", () => {
    // Exception (e), 2026-12-09: the previous assertion ("peerDependencies only, no
    // dependencies entry") shipped a package that could not load. Proven in a virgin
    // container from the published tarball: `npm install <tgz>` leaves dist/ unable to
    // resolve "@sinclair/typebox" imported from dist/clm/live-context-tool.js, so the host
    // registers no extension tool. With the entry below the same harness passes 6/6.
    const pkg = JSON.parse(readFileSync(PKG, "utf8")) as {
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.["@sinclair/typebox"]).toMatch(/^[\^~]?\d/);
    expect(pkg.peerDependencies?.["@sinclair/typebox"]).toBeUndefined();
    expect(pkg.devDependencies?.["@sinclair/typebox"]).toBe("*");
  });
});
