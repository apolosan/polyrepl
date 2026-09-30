(function () {
  const helpers = globalThis.helpers;
  const { execSync } = globalThis.require("node:child_process");

  function run(cmd, timeoutMs) {
    try {
      const out = execSync(cmd, {
        encoding: "utf8",
        timeout: timeoutMs || 30000,
        stdio: ["ignore", "pipe", "pipe"],
      });
      return [String(out), 0];
    } catch (e) {
      if (e.status !== undefined) {
        const stdout = e.stdout ? String(e.stdout) : "";
        const stderr = e.stderr ? String(e.stderr) : "";
        return [stdout + stderr, e.status];
      }
      return ["", 124];
    }
  }

  helpers.def("sh", "run", "Run a shell command; returns (stdout, exit_code).",
    [{ name: "cmd", type: "string", required: true }, { name: "timeout_ms", type: "number" }],
    function (a) { return run(a.cmd, a.timeout_ms || 30000); });

  helpers.def("sh", "has", "True when executable `bin` is on PATH.",
    [{ name: "bin", type: "string", required: true }],
    function (a) {
      const [, code] = run("command -v " + a.bin + " >/dev/null 2>&1", 5000);
      return [code === 0, null];
    });
})();
