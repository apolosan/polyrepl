// helpers/proc.js — process discovery and signalling (node:fs / node:child_process).
// Destructive operations require an explicit confirm flag (AGENTS.md restriction 10).
(function () {
  const nodeRequire = globalThis.require;
  const fs = nodeRequire("node:fs");
  const path = nodeRequire("node:path");
  const cp = nodeRequire("node:child_process");
  const MAX_OUT = 262144;

  /** Resolves a binary name against PATH without invoking a shell. */
  function whichSync(bin) {
    if (typeof bin !== "string" || bin.length === 0) return null;
    if (bin.includes(path.sep)) {
      try { fs.accessSync(bin, fs.constants.X_OK); return bin; } catch { return null; }
    }
    const dirs = String(process.env.PATH || "").split(path.delimiter);
    for (const dir of dirs) {
      if (!dir) continue;
      const candidate = path.join(dir, bin);
      try { fs.accessSync(candidate, fs.constants.X_OK); return candidate; } catch { /* keep looking */ }
    }
    return null;
  }

  helpers.def("proc", "which", "Absolute path of a binary on PATH, or null when absent.",
    [{ name: "bin", required: true }],
    function (a) { return whichSync(helpers.unwrap(a.bin, "bin")); });

  helpers.def("proc", "list", "Running processes as {pid, command} records (bounded by limit).",
    [{ name: "limit" }],
    function (a) {
      const raw = helpers.unwrap(a.limit, "limit");
      const limit = typeof raw === "number" && raw > 0 ? Math.min(Math.floor(raw), 1000) : 200;
      let text = "";
      try {
        text = cp.execFileSync("ps", ["-eo", "pid=,comm="], { encoding: "utf8", maxBuffer: MAX_OUT, timeout: 5000 });
      } catch (e) {
        return [null, "proc.list: ps failed: " + String(e && e.message ? e.message : e)];
      }
      const out = [];
      for (const line of String(text).split(String.fromCharCode(10))) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const sp = trimmed.indexOf(" ");
        const pid = Number(sp === -1 ? trimmed : trimmed.slice(0, sp));
        if (!Number.isFinite(pid)) continue;
        out.push({ pid, command: (sp === -1 ? "" : trimmed.slice(sp + 1)).trim() });
        if (out.length >= limit) break;
      }
      return out;
    });

  helpers.def("proc", "alive", "True when a PID exists and is signalable.",
    [{ name: "pid", type: "number", required: true }],
    function (a) {
      try { process.kill(a.pid, 0); return true; } catch (e) { return e && e.code === "EPERM"; }
    });

  helpers.def("proc", "kill", "Signal a process. Requires confirm=true (restriction 10).",
    [{ name: "pid", type: "number", required: true }, { name: "signal" }, { name: "confirm" }],
    function (a) {
      if (a.confirm !== true) {
        return [null, "proc.kill: refusing to signal pid " + a.pid + " without confirm=true (AGENTS.md restriction 10)"];
      }
      const signal = a.signal || "SIGTERM";
      try { process.kill(a.pid, signal); return { pid: a.pid, signal, ok: true }; }
      catch (e) { return [null, "proc.kill: " + String(e && e.message ? e.message : e)]; }
    });

  helpers.def("proc", "command", "Command line of a running PID from /proc (linux), or null.",
    [{ name: "pid", type: "number", required: true }],
    function (a) {
      try {
        const raw = fs.readFileSync("/proc/" + a.pid + "/cmdline", "utf8");
        const cmd = raw.split(String.fromCharCode(0)).filter((s) => s.length > 0).join(" ");
        return cmd.length > 0 ? cmd : null;
      } catch { return null; }
    });
})();