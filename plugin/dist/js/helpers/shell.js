// helpers/shell.js — subprocess execution with argv (no implicit shell) + timeouts.
(function () {
  const nodeRequire = globalThis.require;
  const cp = nodeRequire("node:child_process");
  const DEFAULT_MAX_BYTES = 65536;
  const DEFAULT_TIMEOUT_MS = 30000;

  function clip(text, maxBytes) {
    const s = String(text === undefined || text === null ? "" : text);
    if (Buffer.byteLength(s, "utf8") <= maxBytes) return s;
    const cut = s.slice(0, maxBytes);
    return cut + String.fromCharCode(10) + "[output truncated at " + maxBytes + " bytes]";
  }

  function finish(res, maxBytes, startedAt) {
    const timedOut = Boolean(res.error && (res.error.code === "ETIMEDOUT" || res.signal === "SIGTERM"));
    return {
      code: typeof res.status === "number" ? res.status : (timedOut ? -1 : 1),
      stdout: clip(res.stdout, maxBytes),
      stderr: clip(res.stderr, maxBytes),
      timed_out: timedOut,
      duration_ms: Date.now() - startedAt,
      error: res.error && !timedOut ? String(res.error.message || res.error) : null,
    };
  }

  helpers.def("shell", "run", "Run a binary with an argv array (no shell interpolation). Never throws.",
    [{ name: "command", required: true }, { name: "args", type: "array" }, { name: "cwd" }, { name: "timeout_ms", type: "number" }, { name: "max_bytes", type: "number" }],
    function (a) {
      const startedAt = Date.now();
      const maxBytes = a.max_bytes === undefined ? DEFAULT_MAX_BYTES : a.max_bytes;
      const res = cp.spawnSync(a.command, a.args || [], {
        cwd: a.cwd,
        timeout: a.timeout_ms === undefined ? DEFAULT_TIMEOUT_MS : a.timeout_ms,
        encoding: "utf8",
        maxBuffer: Math.max(262144, maxBytes * 4),
      });
      return finish(res, maxBytes, startedAt);
    });
  helpers.def("shell", "exec", "Run a command line through /bin/sh -c (documented shell access). Never throws.",
    [{ name: "command_line", required: true }, { name: "cwd" }, { name: "timeout_ms", type: "number" }, { name: "max_bytes", type: "number" }],
    function (a) {
      const startedAt = Date.now();
      const maxBytes = a.max_bytes === undefined ? DEFAULT_MAX_BYTES : a.max_bytes;
      const res = cp.spawnSync("/bin/sh", ["-c", a.command_line], {
        cwd: a.cwd,
        timeout: a.timeout_ms === undefined ? DEFAULT_TIMEOUT_MS : a.timeout_ms,
        encoding: "utf8",
        maxBuffer: Math.max(262144, maxBytes * 4),
      });
      return finish(res, maxBytes, startedAt);
    });
  helpers.def("shell", "quote", "Single-quote a value for safe shell interpolation.",
    [{ name: "value", required: true }],
    function (a) { return String.fromCharCode(39) + String(helpers.unwrap(a.value, "value")).split(String.fromCharCode(39)).join(String.fromCharCode(39, 92, 39, 39)) + String.fromCharCode(39); });
  helpers.def("shell", "node_eval", "Run a JS snippet in a fresh node process (isolated).",
    [{ name: "code", required: true }, { name: "timeout_ms", type: "number" }],
    function (a) {
      const startedAt = Date.now();
      const res = cp.spawnSync("node", ["-e", String(a.code)], {
        timeout: a.timeout_ms === undefined ? DEFAULT_TIMEOUT_MS : a.timeout_ms, encoding: "utf8", maxBuffer: 262144,
      });
      return finish(res, DEFAULT_MAX_BYTES, startedAt);
    });
})();