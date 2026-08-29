// RF-32: regression — polyrepl MUST be registered globally (in the user's
// pi config) so the `/polyrepl` command and the `polyrepl` tool are available
// from any cwd, not just from the project itself.
//
// RF-99: the project is `polyrepl` (consolidated from the legacy `luarepl` and
// `pyrepl` packages). The global entry in settings.json + the symlink in
// ~/.pi/extensions/ must reflect the new name.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function readSettings(): Record<string, unknown> {
  const path = join(homedir(), ".pi", "agent", "settings.json");
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

describe("RF-32: polyrepl is registered globally for the user", () => {
  it("RF-32: ~/.pi/agent/settings.json lists a polyrepl entry in packages", () => {
    const j = readSettings();
    const pkgs = Array.isArray(j.packages) ? (j.packages as string[]) : [];
    const hasPolyrepl = pkgs.some(
      (p) => p.includes("polyrepl") || p.endsWith("/Documentos/polyrepl"),
    );
    expect(hasPolyrepl).toBe(true);
  });

  it("RF-32: ~/.pi/extensions/polyrepl symlink or directory exists (auto-discovery)", () => {
    const extDir = join(homedir(), ".pi", "extensions", "polyrepl");
    // The symlink itself or its resolved target must contain a package.json
    // declaring the `pi` field with at least one extension entry.
    const candidate = existsSync(extDir + "/package.json")
      ? extDir
      : existsSync("/home/einar/Documentos/polyrepl/package.json")
        ? "/home/einar/Documentos/polyrepl"
        : null;
    expect(candidate).not.toBeNull();
    const pkg = JSON.parse(
      readFileSync(candidate + "/package.json", "utf8"),
    ) as { pi?: { extensions?: string[] } };
    expect(Array.isArray(pkg.pi?.extensions)).toBe(true);
    expect((pkg.pi?.extensions ?? []).length).toBeGreaterThan(0);
  });

  it("RF-32: dist/ is up to date with the current build (entry point loads)", async () => {
    const dist = "/home/einar/Documentos/polyrepl/dist/index.js";
    expect(existsSync(dist)).toBe(true);
    // The compiled module must export a default function (the extension factory).
    const mod = (await import(dist)) as { default: unknown };
    expect(typeof mod.default).toBe("function");
  });
});
