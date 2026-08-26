// One-shot MCP stdio bridge invoked by the Lua mcp pack via io.popen.
// Spawns the configured MCP server, performs the JSON-RPC handshake,
// runs tools/list or tools/call, prints a single JSON line, exits.
// Kept dependency-free (node builtins only).
import { spawn } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const argv = process.argv.slice(2);
const args = [];
let project = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--project") { project = argv[++i]; }
  else args.push(argv[i]);
}
const [mode, server] = args; // mode: "tools" | "call"; call also has tool + argfile
const tool = args[2];
const argfile = args[3];

function fail(msg) {
  process.stdout.write(JSON.stringify({ ok: false, error: String(msg) }) + "\n");
  process.exit(0);
}

function loadConfig() {
  const candidates = [];
  if (project) candidates.push(join(project, ".pi", "mcp.json"));
  candidates.push(join(homedir(), ".pi", "agent", "mcp.json"));
  for (const p of candidates) {
    if (existsSync(p)) {
      try { return JSON.parse(readFileSync(p, "utf8")); } catch (e) { /* try next */ }
    }
  }
  return null;
}

const cfg = loadConfig();
if (!cfg || !cfg.mcpServers) fail("no mcp.json found (project .pi/mcp.json or ~/.pi/agent/mcp.json)");
const svc = cfg.mcpServers[server];
if (!svc) {
  const known = Object.keys(cfg.mcpServers).sort().join(", ");
  fail(`unknown MCP server "${server}"; known: ${known}`);
}
if (svc.type === "remote" || svc.url) {
  fail(`server "${server}" is remote (url ${svc.url || "?"}); bridge supports stdio servers only (v1)`);
}

const child = spawn(svc.command, svc.args || [], {
  env: { ...process.env, ...(svc.env || {}) },
  stdio: ["pipe", "pipe", "pipe"],
});

let buf = "";
let stderrTail = "";
let nextId = 1;
const pending = new Map();
let initialized = false;

const timer = setTimeout(() => {
  fail(`bridge timeout talking to "${server}"`);
  child.kill("SIGKILL");
}, 15000);

function send(method, params, id) {
  const msg = { jsonrpc: "2.0", method, params, id };
  child.stdin.write(JSON.stringify(msg) + "\n");
}

function request(method, params) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    send(method, params, id);
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error("no response from server")); } }, 14000);
  });
}

child.stdout.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || "rpc error"));
      else p.resolve(msg.result);
    }
  }
});
child.stderr.on("data", (d) => {
  stderrTail = (stderrTail + d.toString()).slice(-800);
});
child.on("exit", () => { clearTimeout(timer); });

try {
  const init = await request("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "luarepl-bridge", version: "0.4.0" },
  });
  if (!init || !init.serverInfo) fail("bad initialize response");
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  initialized = true;

  let result;
  if (mode === "tools") {
    result = await request("tools/list", {});
  } else if (mode === "call") {
    let callArgs = {};
    if (argfile) {
      try { callArgs = JSON.parse(readFileSync(argfile, "utf8")); }
      catch (e) { fail("cannot read args file: " + e.message); }
    }
    result = await request("tools/call", { name: tool, arguments: callArgs });
  } else {
    fail(`unknown bridge mode "${mode}"`);
  }
  clearTimeout(timer);
  process.stdout.write(JSON.stringify({ ok: true, result }) + "\n");
  child.kill();
  process.exit(0);
} catch (e) {
  clearTimeout(timer);
  const why = stderrTail ? `; server stderr: ${stderrTail}` : "";
  fail(`bridge error: ${e.message}${why}`);
  child.kill();
  process.exit(1);
}
