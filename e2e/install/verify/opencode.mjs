// OpenCode: install the plugin the documented way, then prove the module loads and the
// host still boots with the plugin present.
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { run, step, assert, finish } from "./lib.mjs";

const SOURCE = "/dist-artifacts/plugin-opencode";
const HOME = process.env.HOME;
const PLUGIN_DIR = join(HOME, ".config", "opencode", "plugins", "polyrepl");
const WORK = "/work";

// RF-E2E-OC-01: the plugin bundle is complete (it is copied verbatim by users).
await step("RF-E2E-OC-01 plugin bundle carries dist, runtime deps and package metadata", () => {
  for (const rel of ["dist/opencode/plugin.js", "dist/opencode/tui.js", "dist/opencode/rpc.js", "dist/polyrepl_core.wasm", "package.json", "LICENSE"]) {
    assert(existsSync(join(SOURCE, rel)), `plugin bundle missing ${rel}`);
  }
});

// RF-E2E-OC-02: the documented install (copy the bundle) works.
await step("RF-E2E-OC-02 plugin copies into ~/.config/opencode/plugins/polyrepl", () => {
  mkdirSync(join(HOME, ".config", "opencode", "plugins"), { recursive: true });
  cpSync(SOURCE, PLUGIN_DIR, { recursive: true });
  assert(existsSync(join(PLUGIN_DIR, "dist/opencode/plugin.js")), "plugin.js missing after copy");
});

// RF-E2E-OC-03: the installed module imports cleanly and exposes the plugin handle.
await step("RF-E2E-OC-03 installed plugin module loads and exposes a plugin handle", async () => {
  const mod = await import(pathToFileURL(join(PLUGIN_DIR, "dist/opencode/plugin.js")).href);
  const handle = mod.default ?? mod.polyrepl ?? mod.plugin;
  assert(handle, `no plugin export found; exports: ${Object.keys(mod).join(", ")}`);
  const callable = typeof handle === "function";
  const shaped = handle && typeof handle === "object" && typeof handle.setup === "function";
  assert(callable || shaped, `plugin export is neither a function nor { setup }: ${typeof handle}`);
  return callable ? "function export" : "object with setup()";
});

// RF-E2E-OC-04: the host still boots with the plugin installed.
await step("RF-E2E-OC-04 `opencode` starts with the plugin installed", () => {
  const version = run("opencode", ["--version"], { cwd: WORK, timeout: 60000 });
  assert(version.ok, `opencode --version failed (exit ${version.code}): ${version.stderr || version.stdout}`);
  const list = run("opencode", ["api", "plugin.list", "--standalone"], { cwd: WORK, timeout: 120000 });
  assert(list.ok, `opencode plugin listing failed (exit ${list.code}): ${list.stderr || list.stdout}`);
  return version.stdout.trim().split("\n")[0];
});

finish("opencode");
