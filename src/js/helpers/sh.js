(function () {
  const helpers = globalThis.helpers;
  const { execSync } = globalThis.require("node:child_process");

  /** Numeric params may arrive as numeric strings from the host-call channel; an
   *  options table is also tolerated (`run(cmd, { timeout_ms })`) because that is the
   *  Lua/Python call shape. Falls back to 30 s only for values that are not a positive
   *  finite number, so a bad timeout can never masquerade as an immediate 124 exit. */
  function normalizeTimeout(value) {
    const raw = value && typeof value === "object" ? value.timeout_ms : value;
    const n = typeof raw === "string" ? Number(raw) : raw;
    return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 30000;
  }

  function run(cmd, timeoutMs) {
    try {
      const out = execSync(String(cmd), {
        encoding: "utf8",
        timeout: normalizeTimeout(timeoutMs),
        stdio: ["ignore", "pipe", "pipe"],
      });
      return [String(out), 0];
    } catch (e) {
      const stdout = e.stdout ? String(e.stdout) : "";
      const stderr = e.stderr ? String(e.stderr) : "";
      // A genuine timeout is SIGTERM'd by Node: `status` is null and the failure is
      // reported through `signal`/`code`. Map it to the documented 124 exit code.
      if (e && (e.signal === "SIGTERM" || e.code === "ETIMEDOUT")) return [stdout + stderr, 124];
      if (e && typeof e.status === "number") return [stdout + stderr, e.status];
      if (e && e.status === null) return [stdout + stderr, 1];
      return [stdout + stderr || String(e && e.message ? e.message : e), 124];
    }
  }

  helpers.def("sh", "run", "Run a shell command; returns (stdout, exit_code).",
    [{ name: "cmd", type: "string", required: true }, { name: "timeout_ms", type: "number" }],
    function (a) { return run(a.cmd, a.timeout_ms); });

  helpers.def("sh", "has", "True when executable `bin` is on PATH.",
    [{ name: "bin", type: "string", required: true }],
    function (a) {
      // RF-HLP-CORE-06: single-quoted, so the argument is a name, never a command.
      const [, code] = run("command -v -- '" + String(a.bin).replace(/'/g, "'\\''") + "' >/dev/null 2>&1", 5000);
      return code === 0;
    });
})();
