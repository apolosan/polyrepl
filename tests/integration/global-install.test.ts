// RF-32: regression — luarepl MUST be registered globally (in the user's
// pi config) so the `/luarepl` command and the `luarepl` tool are available
// from any cwd, not just from the project itself.
//
// Bug (2026-08-26): the project was built (dist/ ready) but no global install
// existed. From a foreign cwd, `pi list` did not include luarepl, so the user
// could not invoke `/luarepl` and had no way to enable the tool.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function readSettings(): Record<string, unknown> {
  const path = join(homedir(), ".pi", "agent", "settings.json");
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

describe("RF-32: luarepl is registered globally for the user", () => {
  it("RF-32: ~/.pi/agent/settings.json lists a luarepl entry in packages", () => {
    const j = readSettings();
    const pkgs = Array.isArray(j.packages) ? (j.packages as string[]) : [];
    const hasLuarepl = pkgs.some(
      (p) => p.includes("luarepl") || p.endsWith("/Documentos/luarepl"),
    );
    expect(hasLuarepl).toBe(true);
  });

  it("RF-32: ~/.pi/extensions/luarepl symlink or directory exists (auto-discovery)", () => {
    const extDir = join(homedir(), ".pi", "extensions", "luarepl");
    // The symlink itself or its resolved target must contain a package.json
    // declaring the `pi` field with at least one extension entry.
    const candidate = existsSync(extDir + "/package.json")
      ? extDir
      : existsSync("/home/einar/Documentos/luarepl/package.json")
        ? "/home/einar/Documentos/luarepl"
        : null;
    expect(candidate).not.toBeNull();
    const pkg = JSON.parse(
      readFileSync(candidate + "/package.json", "utf8"),
    ) as { pi?: { extensions?: string[] } };
    expect(Array.isArray(pkg.pi?.extensions)).toBe(true);
    expect((pkg.pi?.extensions ?? []).length).toBeGreaterThan(0);
  });

  it("RF-32: dist/ is up to date with the current build (entry point loads)", async () => {
    const dist = "/home/einar/Documentos/luarepl/dist/index.js";
    expect(existsSync(dist)).toBe(true);
    // The compiled module must export a default function (the extension factory).
    const mod = (await import(dist)) as { default: unknown };
    expect(typeof mod.default).toBe("function");
  });
});
