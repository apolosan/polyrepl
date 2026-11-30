// Claude Code: install the plugin from the published marketplace, then prove the bundled
// MCP server and hook CLI from the INSTALLED copy actually run.
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { run, step, assert, finish } from "./lib.mjs";

const MARKETPLACE = "/dist-artifacts/marketplace";
const WORK = "/work";
const HOME = process.env.HOME;

function findPluginRoot(dir, depth = 0) {
  if (depth > 6 || !existsSync(dir)) return undefined;
  if (existsSync(join(dir, "dist", "claude", "server-main.js"))) return dir;
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    try {
      if (statSync(path).isDirectory()) {
        const found = findPluginRoot(path, depth + 1);
        if (found) return found;
      }
    } catch {
      // unreadable entry: skip
    }
  }
  return undefined;
}

// RF-E2E-CC-01: the marketplace registers.
await step(`RF-E2E-CC-01 \`claude plugin marketplace add ${MARKETPLACE}\` succeeds`, () => {
  const r = run("claude", ["plugin", "marketplace", "add", MARKETPLACE], { cwd: WORK });
  assert(r.ok, `marketplace add failed (exit ${r.code}): ${r.stderr || r.stdout}`);
});

// RF-E2E-CC-02: the plugin installs from it.
await step("RF-E2E-CC-02 `claude plugin install polyrepl@polyrepl` succeeds", () => {
  const r = run("claude", ["plugin", "install", "polyrepl@polyrepl"], { cwd: WORK });
  assert(r.ok, `plugin install failed (exit ${r.code}): ${r.stderr || r.stdout}`);
});

// RF-E2E-CC-03: the install is visible to the CLI.
await step("RF-E2E-CC-03 `claude plugin list` reports polyrepl", () => {
  const r = run("claude", ["plugin", "list"], { cwd: WORK });
  assert(r.ok, `plugin list failed (exit ${r.code}): ${r.stderr}`);
  assert(/polyrepl/.test(r.stdout + r.stderr), `polyrepl absent from \`claude plugin list\`:\n${r.stdout}`);
});

// RF-E2E-CC-04: the INSTALLED copy still carries its runtime payload.
const pluginRoot = findPluginRoot(join(HOME, ".claude"));
await step("RF-E2E-CC-04 installed plugin carries dist, wasm core, MCP config and hooks", () => {
  assert(pluginRoot, `no installed plugin root with dist/claude/server-main.js under ${HOME}/.claude`);
  for (const rel of ["dist/claude/server-main.js", "dist/claude/cli.js", "dist/polyrepl_core.wasm", ".mcp.json", "hooks/hooks.json"]) {
    assert(existsSync(join(pluginRoot, rel)), `installed plugin missing ${rel}`);
  }
  return pluginRoot;
});

// RF-E2E-CC-05: the bundled MCP server answers a real JSON-RPC handshake and lists its tool.
await step("RF-E2E-CC-05 bundled MCP server answers initialize + tools/list", () => {
  assert(pluginRoot, "plugin root unresolved");
  const script = `
const { spawn } = require("node:child_process");
const child = spawn(process.execPath, [process.argv[1]], {
  env: { ...process.env, POLYREPL_PROJECT_ROOT: process.cwd(), POLYREPL_HOST: "claude-code", POLYREPL_AUTOINSTALL_BINARIES: "0" },
  stdio: ["pipe", "pipe", "pipe"],
});
let buf = "";
const send = (m) => child.stdin.write(JSON.stringify(m) + "\\n");
child.stdout.on("data", (d) => {
  buf += d.toString();
  const lines = buf.split("\\n");
  buf = lines.pop();
  for (const line of lines) {
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id === 1) { send({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }); send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }); }
    if (msg.id === 1 && msg.error) { console.log("INIT_ERROR " + JSON.stringify(msg.error)); process.exit(3); }
    if (msg.id === 2) {
      const names = (msg.result?.tools ?? []).map((t) => t.name);
      console.log("TOOLS " + JSON.stringify(names));
      child.kill();
      process.exit(names.length ? 0 : 4);
    }
  }
});
send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "polyrepl-e2e", version: "1.0.0" } } });
setTimeout(() => { console.log("TIMEOUT"); child.kill(); process.exit(5); }, 30000);
`;
  const r = run("node", ["-e", script, join(pluginRoot, "dist/claude/server-main.js")], { cwd: WORK, timeout: 40000 });
  assert(r.ok, `MCP handshake failed (exit ${r.code}): ${r.stdout} ${r.stderr}`);
  assert(/TOOLS \["/.test(r.stdout), `tools/list returned no tool: ${r.stdout}`);
  return r.stdout.trim().split("\n").pop();
});

// RF-E2E-CC-06: the hook entrypoint the plugin registers runs and exits clean.
await step("RF-E2E-CC-06 hook CLI (SessionStart) runs against the installed plugin", () => {
  assert(pluginRoot, "plugin root unresolved");
  const r = run("node", [join(pluginRoot, "dist/claude/cli.js"), "hook", "SessionStart"], {
    cwd: WORK,
    input: "",
    env: { ...process.env, POLYREPL_PROJECT_ROOT: WORK, POLYREPL_HOST: "claude-code", POLYREPL_AUTOINSTALL_BINARIES: "0" },
    timeout: 40000,
  });
  assert(r.ok, `hook CLI failed (exit ${r.code}): ${r.stderr || r.stdout}`);
});

finish("claude");
