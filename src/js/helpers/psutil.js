// helpers/psutil.js — host resource introspection mirroring the Python `psutil` pack.
(function () {
  const nodeRequire = globalThis.require;
  const os = nodeRequire("node:os");
  const fs = nodeRequire("node:fs");
  const MiB = 1048576;

  function physicalCores() {
    try {
      const info = fs.readFileSync("/proc/cpuinfo", "utf8");
      const m = /cpu cores\s*:\s*([0-9]+)/.exec(info);
      if (m) return Number(m[1]) * physicalPackages();
    } catch { /* fall through */ }
    return os.cpus().length;
  }
  function physicalPackages() {
    try {
      const ids = new Set();
      for (const line of fs.readFileSync("/proc/cpuinfo", "utf8").split(String.fromCharCode(10))) {
        const m = /physical id\s*:\s*([0-9]+)/.exec(line);
        if (m) ids.add(m[1]);
      }
      return Math.max(1, ids.size);
    } catch { return 1; }
  }

  helpers.def("psutil", "cpu_count", "Logical CPUs by default; physical cores with { logical: false }.",
    [{ name: "logical" }],
    function (a) {
      const raw = helpers.unwrap(a.logical, "logical");
      return raw === false ? physicalCores() : os.cpus().length;
    });
  helpers.def("psutil", "cpu_percent", "CPU usage of THIS process over a short sampling window.",
    [{ name: "interval_ms" }],
    async function (a) {
      const rawInterval = helpers.unwrap(a.interval_ms, "interval_ms");
      const window = Math.min(1000, Math.max(0, typeof rawInterval === "number" ? rawInterval : 100));
      const before = process.cpuUsage();
      const t0 = process.hrtime.bigint();
      await new Promise((r) => setTimeout(r, window));
      const used = process.cpuUsage(before);
      const elapsedUs = Number(process.hrtime.bigint() - t0) / 1000;
      const pct = elapsedUs <= 0 ? 0 : ((used.user + used.system) / elapsedUs) * 100;
      return Math.round(pct * 100) / 100;
    });
  helpers.def("psutil", "virtual_memory", "Host memory in bytes plus used percent.",
    [],
    function () {
      const total = os.totalmem(), free = os.freemem();
      return { total, available: free, used: total - free, percent: Math.round(((total - free) / total) * 10000) / 100, total_mb: Math.round(total / MiB), available_mb: Math.round(free / MiB) };
    });
  helpers.def("psutil", "disk_usage", "Disk usage for a path (bytes + percent).",
    [{ name: "path" }],
    function (a) {
      const target = String(helpers.unwrap(a.path, "path") === undefined ? "/" : helpers.unwrap(a.path, "path"));
      try {
        const st = fs.statfsSync(target);
        const total = st.blocks * st.bsize, free = st.bavail * st.bsize;
        const used = total - free;
        return { path: target, total, used, free, percent: total === 0 ? 0 : Math.round((used / total) * 10000) / 100 };
      } catch (e) { return [null, "psutil.disk_usage: " + String(e && e.message ? e.message : e)]; }
    });
  helpers.def("psutil", "list_processes", "Running processes with pid, command and RSS (KiB) when readable.",
    [{ name: "limit" }],
    function (a) {
      const rawLimit = helpers.unwrap(a.limit, "limit");
      const listed = helpers.proc.list({ limit: typeof rawLimit === "number" ? rawLimit : 200 });
      // proc.list returns a raw array on success but a `[null, error]` tuple when the
      // process table is unreadable (e.g. `ps` is not installed). Do not let the
      // tuple fall through to `.map` — that turned a clean error into a TypeError.
      if (Array.isArray(listed) && listed.length === 2 && listed[0] === null) return listed;
      if (!Array.isArray(listed)) return [null, "psutil.list_processes: unexpected process table: " + String(listed)];
      return listed.map(function (entry) {
        const out = { pid: entry.pid, command: entry.command };
        try {
          const status = fs.readFileSync("/proc/" + entry.pid + "/status", "utf8");
          const rss = /VmRSS:\s*([0-9]+)\s*kB/.exec(status);
          if (rss) out.rss_kb = Number(rss[1]);
          const state = /State:\s*([A-Z])/.exec(status);
          if (state) out.state = state[1];
        } catch { /* process may be gone or protected */ }
        return out;
      });
    });
  helpers.def("psutil", "kill_process", "Terminate a process by PID. Requires confirm=true (restriction 10).",
    [{ name: "pid", type: "number", required: true }, { name: "force" }, { name: "confirm" }],
    function (a) {
      if (a.confirm !== true) return [null, "psutil.kill_process: refusing to signal pid " + a.pid + " without confirm=true (AGENTS.md restriction 10)"];
      return helpers.proc.kill({ pid: a.pid, signal: a.force === true ? "SIGKILL" : "SIGTERM", confirm: true });
    });
})();
