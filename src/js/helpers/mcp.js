// helpers/mcp.js — MCP client: discovery at the real pi locations (adapter +
// per-extension .mcp.json) with ${VAR} expansion, stdio + streamable HTTP. Zero deps.
(function () {
  const nodeRequire = globalThis.require;
  const fs = nodeRequire("node:fs");
  const path = nodeRequire("node:path");
  const os = nodeRequire("node:os");
  const cp = nodeRequire("node:child_process");
  const DEFAULT_TIMEOUT = 20000;
  const VAR_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

  function rootOf(a) { const raw = helpers.unwrap(a ? a.root : undefined, "root"); return typeof raw === "string" && raw.length > 0 ? raw : process.cwd(); }

  /** Ordered main-config candidates: explicit override first, then project, then host. */
  function mainConfigPaths(root) {
    const out = [];
    if (process.env.JSREPL_MCP_CONFIG) out.push(process.env.JSREPL_MCP_CONFIG);
    out.push(path.join(root, ".pi", "mcp.json"));
    out.push(path.join(root, ".mcp.json"));
    out.push(path.join(os.homedir(), ".pi", "agent", "mcp-adapter.json"));
    out.push(path.join(os.homedir(), ".pi", "agent", "mcp.json"));
    out.push(path.join(os.homedir(), ".config", "mcp", "servers.json"));
    return out;
  }

  /** RF-JSH-16: pi publishes MCP servers per extension too (~/.pi/extensions/<x>/.mcp.json). */
  function extensionConfigPaths(root) {
    const bases = [path.join(root, ".pi", "extensions"), path.join(os.homedir(), ".pi", "extensions")];
    const out = [];
    for (const base of bases) {
      let list = [];
      try { list = fs.readdirSync(base, { withFileTypes: true }); } catch { continue; }
      for (const entry of list) {
        if (!entry.isDirectory()) continue;
        out.push(path.join(base, entry.name, ".mcp.json"));
      }
    }
    return out;
  }

  function readServers(file) {
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
    const servers = raw && (raw.mcpServers || raw.servers);
    if (!servers || typeof servers !== "object") return null;
    const out = {};
    for (const name of Object.keys(servers)) {
      const spec = servers[name] && typeof servers[name] === "object" ? servers[name] : {};
      out[name] = Object.assign({}, spec, { __source: file, __dir: path.dirname(file) });
    }
    return out;
  }

  function configOf(a) {
    const root = rootOf(a);
    const paths = [];
    let servers = {};
    let primary = null;
    for (const file of mainConfigPaths(root)) {
      const found = readServers(file);
      if (!found) continue;
      paths.push(file);
      if (!primary) { primary = file; servers = Object.assign(servers, found); }
    }
    for (const file of extensionConfigPaths(root)) {
      const found = readServers(file);
      if (!found) continue;
      paths.push(file);
      for (const name of Object.keys(found)) if (!servers[name]) servers[name] = found[name];
    }
    return { path: primary, paths, servers };
  }

  function expand(value, ctx) {
    if (typeof value === "string") {
      return value.replace(new RegExp(VAR_RE.source, "g"), function (_m, name) {
        return ctx[name] === undefined ? "" : String(ctx[name]);
      });
    }
    if (Array.isArray(value)) return value.map(function (v) { return expand(v, ctx); });
    if (value && typeof value === "object") {
      const out = {};
      for (const key of Object.keys(value)) out[key] = expand(value[key], ctx);
      return out;
    }
    return value;
  }

  /** ${CLAUDE_PLUGIN_ROOT} is the extension directory (pi's convention), then process.env. */
  function ctxFor(spec) {
    const ctx = {};
    for (const key of Object.keys(process.env)) ctx[key] = process.env[key];
    ctx.CLAUDE_PLUGIN_ROOT = spec.__dir || process.cwd();
    ctx.POLYREPL_ROOT = process.cwd();
    return ctx;
  }

  function spawnSpec(spec) {
    const ctx = ctxFor(spec);
    const fromExtension = typeof spec.__source === "string" && spec.__source.includes(path.join(".pi", "extensions"));
    return {
      command: expand(spec.command || spec.bin || "", ctx),
      args: expand(Array.isArray(spec.args) ? spec.args : [], ctx),
      env: expand(spec.env || {}, ctx),
      cwd: spec.cwd ? expand(spec.cwd, ctx) : (fromExtension ? spec.__dir : process.cwd()),
    };
  }

  function rpcOverStdio(spec, timeoutMs) {
    const conf = spawnSpec(spec);
    const child = cp.spawn(conf.command, conf.args, {
      stdio: ["pipe", "pipe", "pipe"],
      cwd: conf.cwd,
      env: Object.assign({}, process.env, conf.env),
    });
    let buffer = "";
    let stderr = "";
    const pending = new Map();
    child.stdout.on("data", function (chunk) {
      buffer += chunk.toString("utf8");
      let idx = buffer.indexOf(String.fromCharCode(10));
      while (idx >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line.length > 0 && line.startsWith("{")) {
          try {
            const msg = JSON.parse(line);
            if (msg.id !== undefined && pending.has(msg.id)) pending.get(msg.id)(msg);
          } catch { /* ignore non-JSON diagnostics */ }
        }
        idx = buffer.indexOf(String.fromCharCode(10));
      }
    });
    child.stderr.on("data", function (chunk) { stderr += chunk.toString("utf8"); });
    child.on("error", function (e) {
      stderr += String(e && e.message ? e.message : e);
      for (const id of Array.from(pending.keys())) {
        const resolve = pending.get(id);
        pending.delete(id);
        resolve({ error: { message: "spawn failed: " + stderr.trim() } });
      }
    });
    const send = function (id, method, params) {
      try { child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params: params || {} }) + String.fromCharCode(10)); }
      catch (e) { stderr += String(e && e.message ? e.message : e); }
    };
    const call = function (id, method, params) {
      return new Promise(function (resolve) {
        pending.set(id, resolve);
        send(id, method, params);
        setTimeout(function () {
          if (pending.has(id)) {
            pending.delete(id);
            resolve({ error: { message: "timeout waiting for " + method + (stderr.trim() ? " (" + stderr.trim().slice(0, 200) + ")" : "") } });
          }
        }, timeoutMs);
      });
    };
    return { child, call, stderr: function () { return stderr; } };
  }

  function notify(session, method, params) {
    try { session.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + String.fromCharCode(10)); }
    catch { /* ignore */ }
  }

  async function stdioSession(spec, timeoutMs, fn) {
    const session = rpcOverStdio(spec, timeoutMs);
    try {
      const init = await session.call(1, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "polyrepl-js", version: "1" },
      });
      if (init && init.error) throw new Error(init.error.message || "initialize failed");
      notify(session, "notifications/initialized", {});
      return await fn(session);
    } finally {
      try { session.child.kill(); } catch { /* already gone */ }
    }
  }

  async function httpCall(spec, method, params, timeoutMs) {
    const ctx = ctxFor(spec);
    const url = expand(spec.url || "", ctx);
    const headers = expand(spec.headers || {}, ctx);
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, timeoutMs);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: Object.assign({ "content-type": "application/json", accept: "application/json, text/event-stream" }, headers),
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params || {} }),
        signal: controller.signal,
      });
      const text = await res.text();
      const jsonLine = text.split(String.fromCharCode(10)).find(function (l) { return l.trim().startsWith("{"); }) || text;
      return JSON.parse(jsonLine);
    } catch (e) {
      return { error: { message: "mcp: http transport failed: " + String(e && e.message ? e.message : e) } };
    } finally { clearTimeout(timer); }
  }

  function specOf(a) {
    const conf = configOf(a);
    const name = String(a.server === undefined ? "" : a.server);
    return { conf, name, spec: conf.servers[name] };
  }

  helpers.def("mcp", "config", "MCP configuration sources found (paths) and the servers they declare.",
    [{ name: "root" }],
    function (a) {
      const conf = configOf(a);
      const servers = Object.keys(conf.servers);
      return { path: conf.path, paths: conf.paths, servers, count: servers.length, found: Boolean(conf.path) };
    });
  helpers.def("mcp", "servers", "Configured MCP servers with transport kind and source file.",
    [{ name: "root" }],
    function (a) {
      const conf = configOf(a);
      return Object.keys(conf.servers).sort().map(function (name) {
        const spec = conf.servers[name] || {};
        return {
          name,
          transport: spec.url ? "http" : (spec.command || spec.bin) ? "stdio" : "unknown",
          url: spec.url || null,
          command: spec.command || spec.bin || null,
          source: spec.__source || null,
        };
      });
    });
  helpers.def("mcp", "list_tools", "Tool list of one MCP server (tools/list). Returns [tools, error].",
    [{ name: "server", required: true }, { name: "timeout_ms", type: "number" }, { name: "root" }],
    async function (a) {
      const picked = specOf(a);
      if (!picked.spec) return [null, "mcp.list_tools: unknown server " + picked.name + " (run helpers.mcp.servers())"];
      const timeout = typeof a.timeout_ms === "number" ? a.timeout_ms : DEFAULT_TIMEOUT;
      try {
        if (picked.spec.url) {
          const res = await httpCall(picked.spec, "tools/list", {}, timeout);
          if (res.error) return [null, "mcp.list_tools: " + res.error.message];
          return [(res.result && res.result.tools) || [], null];
        }
        const tools = await stdioSession(picked.spec, timeout, async function (session) {
          const res = await session.call(2, "tools/list", {});
          if (res.error) throw new Error(res.error.message);
          return (res.result && res.result.tools) || [];
        });
        return [tools, null];
      } catch (e) { return [null, "mcp.list_tools: " + String(e && e.message ? e.message : e)]; }
    });
  helpers.def("mcp", "call", "Call an MCP tool (tools/call). Returns [result, error]; never throws.",
    [{ name: "server", required: true }, { name: "tool", required: true }, { name: "args" }, { name: "timeout_ms", type: "number" }, { name: "root" }],
    async function (a) {
      const picked = specOf(a);
      if (!picked.spec) return [null, "mcp.call: unknown server " + picked.name + " (run helpers.mcp.servers())"];
      const toolName = String(a.tool);
      const args = a.args && typeof a.args === "object" ? a.args : {};
      const timeout = typeof a.timeout_ms === "number" ? a.timeout_ms : DEFAULT_TIMEOUT;
      try {
        if (picked.spec.url) {
          const res = await httpCall(picked.spec, "tools/call", { name: toolName, arguments: args }, timeout);
          if (res.error) return [null, "mcp.call: " + res.error.message];
          return [res.result, null];
        }
        const result = await stdioSession(picked.spec, timeout, async function (session) {
          const res = await session.call(2, "tools/call", { name: toolName, arguments: args });
          if (res.error) throw new Error(res.error.message);
          return res.result;
        });
        return [result, null];
      } catch (e) { return [null, "mcp.call: " + String(e && e.message ? e.message : e)]; }
    });
  helpers.def("mcp", "text_of", "Flatten an MCP tool result into text (content[].text).",
    [{ name: "result", required: true }],
    function (a) {
      const r = helpers.unwrap(a.result, "result");
      if (!r || !Array.isArray(r.content)) return "";
      return r.content.map(function (part) { return part && typeof part.text === "string" ? part.text : ""; }).filter(function (t) { return t.length > 0; }).join(String.fromCharCode(10));
    });
})();
