// helpers/resource_limit.js — read the process rlimits; setting them is NOT possible
// from Node (no setrlimit binding), so setters return a documented refusal tuple.
(function () {
  const nodeRequire = globalThis.require;
  const fs = nodeRequire("node:fs");

  function readLimit(label) {
    try {
      const text = fs.readFileSync("/proc/self/limits", "utf8");
      const re = new RegExp("^" + label + "\\s+(\\S+)\\s+(\\S+)", "m");
      const m = re.exec(text);
      if (!m) return undefined;
      const soft = m[1];
      return soft === "unlimited" ? null : Number(soft);
    } catch { return undefined; }
  }

  helpers.def("resource_limit", "get_memory_limit", "Soft RLIMIT_AS in bytes, or null when unlimited.",
    [], function () { const v = readLimit("Max address space"); return v === undefined ? [null, "resource_limit: /proc/self/limits is not readable"] : v; });
  helpers.def("resource_limit", "get_cpu_limit", "Soft RLIMIT_CPU in seconds, or null when unlimited.",
    [], function () { const v = readLimit("Max cpu time"); return v === undefined ? [null, "resource_limit: /proc/self/limits is not readable"] : v; });
  helpers.def("resource_limit", "get_file_size_limit", "Soft RLIMIT_FSIZE in bytes, or null when unlimited.",
    [], function () { const v = readLimit("Max file size"); return v === undefined ? [null, "resource_limit: /proc/self/limits is not readable"] : v; });
  helpers.def("resource_limit", "limits", "Every rlimit reported by /proc/self/limits.",
    [], function () {
      try {
        const out = {};
        for (const line of fs.readFileSync("/proc/self/limits", "utf8").split(String.fromCharCode(10)).slice(1)) {
          const m = /^(.+?)\s{2,}(\S+)\s+(\S+)/.exec(line);
          if (!m) continue;
          out[m[1].trim()] = { soft: m[2] === "unlimited" ? null : Number(m[2]), hard: m[3] === "unlimited" ? null : Number(m[3]) };
        }
        return out;
      } catch (e) { return [null, "resource_limit.limits: " + String(e && e.message ? e.message : e)]; }
    });
  helpers.def("resource_limit", "set_memory_limit_mb", "Not supported by Node (no setrlimit) — returns a refusal tuple.",
    [{ name: "mb", required: true }],
    function () { return [null, "resource_limit.set_memory_limit_mb: Node has no setrlimit binding; enforce memory caps with the host (ulimit/prlimit) or a child process"]; });
  helpers.def("resource_limit", "set_cpu_seconds", "Not supported by Node (no setrlimit) — returns a refusal tuple.",
    [{ name: "seconds", required: true }],
    function () { return [null, "resource_limit.set_cpu_seconds: Node has no setrlimit binding; use `helpers.shell.run` with `prlimit` for a child process"]; });
  helpers.def("resource_limit", "set_file_size_limit_mb", "Not supported by Node (no setrlimit) — returns a refusal tuple.",
    [{ name: "mb", required: true }],
    function () { return [null, "resource_limit.set_file_size_limit_mb: Node has no setrlimit binding; use `helpers.shell.run` with `prlimit` for a child process"]; });
})();
