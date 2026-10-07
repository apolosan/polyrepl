// helpers/sys.js — host introspection (node:os / node:process / node:v8). Zero deps.
(function () {
  const nodeRequire = globalThis.require;
  const os = nodeRequire("node:os");
  const v8 = nodeRequire("node:v8");
  const MiB = 1048576;
  const r2 = (n) => Math.round(n * 100) / 100;

  helpers.def("sys", "platform", "OS platform string (linux, darwin, win32).", [], function () { return os.platform(); });
  helpers.def("sys", "arch", "CPU architecture (x64, arm64, ...).", [], function () { return os.arch(); });
  helpers.def("sys", "hostname", "Host name.", [], function () { return os.hostname(); });
  helpers.def("sys", "homedir", "Home directory of the current user.", [], function () { return os.homedir(); });
  helpers.def("sys", "tmpdir", "Directory for temporary files.", [], function () { return os.tmpdir(); });
  helpers.def("sys", "cpus", "CPU count and model.", [], function () {
    const c = os.cpus();
    return { count: c.length, model: (c[0] && c[0].model) || "unknown" };
  });
  helpers.def("sys", "mem", "Host memory snapshot in MiB.", [], function () {
    return { total_mb: r2(os.totalmem() / MiB), free_mb: r2(os.freemem() / MiB) };
  });
  helpers.def("sys", "loadavg", "1/5/15-minute load averages.", [], function () {
    const l = os.loadavg();
    return [r2(l[0]), r2(l[1]), r2(l[2])];
  });
  helpers.def("sys", "uptime", "Host uptime in seconds.", [], function () { return r2(os.uptime()); });
  helpers.def("sys", "pid", "PID of the interpreter process.", [], function () { return process.pid; });
  helpers.def("sys", "cwd", "Current working directory of the REPL process.", [], function () { return process.cwd(); });
  helpers.def("sys", "versions", "Runtime versions (node, v8, openssl, ...).", [], function () {
    return Object.assign({}, process.versions);
  });
  helpers.def("sys", "memory_usage", "Process memory in MiB plus heap limit.", [], function () {
    const m = process.memoryUsage();
    const h = v8.getHeapStatistics();
    return {
      rss_mb: r2(m.rss / MiB),
      heap_used_mb: r2(m.heapUsed / MiB),
      heap_total_mb: r2(m.heapTotal / MiB),
      external_mb: r2(m.external / MiB),
      heap_limit_mb: r2(h.heap_size_limit / MiB),
    };
  });
  helpers.def("sys", "env", "Read one environment variable. Returns [value, error].",
    [{ name: "name", required: true }],
    function (a) {
      const name = helpers.unwrap(a.name, "name");
      if (typeof name !== "string" || name.length === 0) return [null, "sys.env: name must be a non-empty string"];
      const value = process.env[name];
      if (value === undefined) return [null, "sys.env: " + name + " is not set"];
      return [value, null];
    });
  helpers.def("sys", "env_names", "Sorted names of the visible environment variables (never their values).",
    [], function () { return Object.keys(process.env).sort(); });
  helpers.def("sys", "info", "One-shot host summary.", [], function () {
    const c = os.cpus();
    return {
      platform: os.platform(), arch: os.arch(), hostname: os.hostname(),
      cpus: c.length, total_mb: r2(os.totalmem() / MiB), free_mb: r2(os.freemem() / MiB),
      node: process.versions.node, uptime_s: r2(os.uptime()),
    };
  });
})();