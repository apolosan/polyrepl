// RF-PKG-01: publishing must produce a loadable tarball — the packed entry point
// (`pi.extensions` / `main` under `dist/`) is regenerated on the publish path, so a
// tree whose `dist/` is absent (gitignored, never built) cannot be published broken.
// Regression cost: 1.1.5 shipped without `dist/` at all (12.7 MB of `plugin/dist` only);
// `pi install npm:@apolosan/polyrepl` then registered neither the tool nor `/polyrepl`.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const PKG = new URL("../../package.json", import.meta.url).pathname;

type Manifest = {
  main?: string;
  files?: string[];
  pi?: { extensions?: string[] };
  scripts?: Record<string, string>;
};

const pkg = JSON.parse(readFileSync(PKG, "utf8")) as Manifest;

describe("publish manifest (RF-PKG-01)", () => {
  it("RF-PKG-01: the declared entry points live inside the shipped 'dist' file set", () => {
    expect(pkg.files).toContain("dist");
    expect(pkg.main).toMatch(/^\.\/dist\/.+\.js$/);
    expect(pkg.pi?.extensions?.length).toBeGreaterThan(0);
    for (const extension of pkg.pi?.extensions ?? []) {
      expect(extension).toMatch(/^\.\/dist\/.+\.js$/);
    }
  });

  it("RF-PKG-01: 'prepack' builds dist, so npm pack/publish cannot upload a tree without it", () => {
    const prepack = pkg.scripts?.prepack;
    expect(prepack, "prepack must exist; without it npm publishes whatever dist/ happens to be on disk").toBeTruthy();
    expect(prepack).toContain("build");
  });

  it("RF-PKG-01: the build that prepack runs is the documented dist build, not a plugin-only bundler", () => {
    // A prepack that only assembled plugin/ (build:claude-plugin) would still upload a
    // tarball whose pi entry point is missing — the exact 1.1.5 failure. The dist build
    // must therefore run first; assembling the bundled plugin afterwards is allowed.
    const prepack = (pkg.scripts?.prepack ?? "").trim();
    expect(prepack.startsWith("bun run build")).toBe(true);
    expect(pkg.scripts?.build).toContain("tsconfig.build.json");
  });

  it("RF-PKG-01: .npmignore never excludes the dist tree that files/ ships", () => {
    const npmignore = readFileSync(new URL("../../.npmignore", import.meta.url).pathname, "utf8");
    const excluded = npmignore
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
    expect(excluded.filter((pattern) => /(^|\/)dist(\/|$)/.test(pattern) && !pattern.includes("plugin"))).toEqual([]);
  });
});
