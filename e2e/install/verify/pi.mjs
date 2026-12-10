// pi: install the published tarball the way `pi install npm:@apolosan/polyrepl` will, then prove the
// agent can actually use the tool.
import { existsSync } from "node:fs";
import { run, step, assert, finish } from "./lib.mjs";
import { loadSdk, openSession, diagnostics, toolExecutable, textOf } from "./session.mjs";

const TARBALL = "/tmp/polyrepl.tgz";
const NPM_ROOT = "/opt/npm";
const INSTALLED = `${NPM_ROOT}/node_modules/polyrepl`;
const WORK = "/work";
// Install source override: after the first publish, set POLYREPL_INSTALL_SOURCE=npm:@apolosan/polyrepl.
const INSTALL_SOURCE = process.env.POLYREPL_INSTALL_SOURCE ?? INSTALLED;

// RF-E2E-PI-01: npm resolves the package's own dependencies (a peer-only typebox used to
// leave dist/ unloadable, so the host silently registered nothing).
await step("RF-E2E-PI-01 an install from the tarball resolves dependencies and ships the runtime payload", () => {
  const r = run("npm", ["install", "--no-audit", "--no-fund", "--prefix", NPM_ROOT, TARBALL], { cwd: WORK, timeout: 300_000 });
  assert(r.ok, `npm install failed (exit ${r.code}): ${r.stderr || r.stdout}`);
  for (const rel of [
    "dist/index.js",
    "dist/claude/server-main.js",
    "dist/opencode/plugin.js",
    "dist/polyrepl_core.wasm",
    "LICENSE",
    "README.md",
    ".claude-plugin/marketplace.json",
    "plugin/dist/claude/server-main.js",
  ]) {
    assert(existsSync(`${INSTALLED}/${rel}`), `missing ${rel} after install`);
  }
  assert(existsSync(`${NPM_ROOT}/node_modules/@sinclair/typebox`), "typebox dependency not installed");
  return "8 artefacts + dependency resolved";
});

// RF-E2E-PI-02: the documented public install command succeeds.
await step(`RF-E2E-PI-02 \`pi install ${INSTALL_SOURCE}\` succeeds`, () => {
  const r = run("pi", ["install", INSTALL_SOURCE], { cwd: WORK });
  assert(r.ok, `pi install failed (exit ${r.code}): ${r.stderr || r.stdout}`);
});

// RF-E2E-PI-03: the installation is recorded so the next session loads it.
await step("RF-E2E-PI-03 `pi list` reports the installed package", () => {
  const r = run("pi", ["list"], { cwd: WORK });
  assert(r.ok, `pi list failed (exit ${r.code}): ${r.stderr}`);
  assert(/polyrepl/.test(r.stdout + r.stderr), `polyrepl absent from \`pi list\`:\n${r.stdout}`);
});

const sdk = await loadSdk();

// RF-E2E-PI-04: a real session loads the INSTALLED extension and activates the tool.
await step("RF-E2E-PI-04 a real session registers and activates the polyrepl tool", async () => {
  const { session, loader } = await openSession(sdk);
  const all = session.getAllTools().map((t) => t.name);
  const active = session.getActiveToolNames();
  session.dispose?.();
  assert(
    all.includes("polyrepl"),
    `polyrepl missing from registered tools: ${all.join(", ")} (${diagnostics(loader)})`,
  );
  assert(active.includes("polyrepl"), `polyrepl missing from active tools: ${active.join(", ")}`);
  return `${all.length} tools registered`;
});

// RF-E2E-PI-05: using the tool really executes code in the shipped default backend (Lua,
// DEFAULT_REPL since 2026-11-20; the JS backend needs an explicit `/polyrepl js on`).
await step("RF-E2E-PI-05 the polyrepl tool executes code in the shipped default backend", async () => {
  const { session, loader } = await openSession(sdk);
  const run = toolExecutable(session, "polyrepl");
  const out = textOf(await run("e2e-call", { code: "AGENT_STATE.n = (AGENT_STATE.n or 40) + 2\nprint(AGENT_STATE.n)" }));
  session.dispose?.();
  assert(/42/.test(out), `expected the printed value 42 in the envelope:\n${out}`);
});

// RF-E2E-PI-06: AGENT_STATE survives the turn boundary — the product's core promise.
await step("RF-E2E-PI-06 AGENT_STATE persists across two tool calls", async () => {
  const { session, loader } = await openSession(sdk);
  const run = toolExecutable(session, "polyrepl");
  await run("e2e-1", { code: "AGENT_STATE.token = 'kept'" });
  const out = textOf(await run("e2e-2", { code: "print(AGENT_STATE.token)" }));
  session.dispose?.();
  assert(/kept/.test(out), `AGENT_STATE did not survive the turn boundary:\n${out}`);
});

finish("pi");
