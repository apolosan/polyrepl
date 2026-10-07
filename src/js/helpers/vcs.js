// helpers/vcs.js — version control through jj (agent-exclusive VCS). Zero deps.
// Read-only commands run freely; mutating commands require confirm=true (AGENTS.md 10/12).
(function () {
  const nodeRequire = globalThis.require;
  const cp = nodeRequire("node:child_process");
  const LF = String.fromCharCode(10);
  const READ = ["status", "log", "diff", "show", "file", "bookmark", "st"];

  function runJj(args, cwd, timeoutMs) {
    const res = cp.spawnSync("jj", args, {
      cwd: cwd || process.cwd(), encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
      timeout: typeof timeoutMs === "number" ? timeoutMs : 20000,
    });
    const missing = Boolean(res.error && res.error.code === "ENOENT");
    return {
      available: !missing,
      exit_code: typeof res.status === "number" ? res.status : (missing ? 127 : 1),
      output: String(res.stdout || "").trim(),
      error: String(res.stderr || "").trim(),
      timed_out: Boolean(res.error && res.error.code === "ETIMEDOUT"),
    };
  }
  function linesOf(text) { return String(text || "").split(LF).filter(function (l) { return l.length > 0; }); }
  function root(a) { return a && typeof a.cwd === "string" ? a.cwd : process.cwd(); }

  helpers.def("vcs", "run", "Run a READ-ONLY jj command... any other jj subcommand requires confirm=true.",
    [{ name: "subcommand", required: true }, { name: "args", type: "array" }, { name: "cwd" }, { name: "confirm" }],
    function (a) {
      const sub = String(helpers.unwrap(a.subcommand, "subcommand"));
      if (!READ.includes(sub) && a.confirm !== true) {
        return [null, "vcs.run: \"" + sub + "\" is not read-only; pass confirm=true (AGENTS.md restriction 10)"];
      }
      return runJj([sub].concat(a.args || []), root(a));
    });
  helpers.def("vcs", "status", "jj status of the working copy.",
    [{ name: "cwd" }],
    function (a) { const r = runJj(["status"], root(a)); return { available: r.available, output: r.output || r.error, exit_code: r.exit_code, clean: r.output.length === 0 && r.exit_code === 0 }; });
  helpers.def("vcs", "log", "Recent changes as text lines (default limit 10).",
    [{ name: "limit" }, { name: "cwd" }],
    function (a) {
      const limit = typeof helpers.unwrap(a.limit, "limit") === "number" ? helpers.unwrap(a.limit, "limit") : 10;
      const r = runJj(["log", "--limit", String(limit), "--no-graph", "-T", "change_id.short() ++ \" \" ++ description.first_line() ++ \"\n\""], root(a));
      return { available: r.available, lines: linesOf(r.output), exit_code: r.exit_code, error: r.error };
    });
  helpers.def("vcs", "diff", "Diff of the working copy or of a revision.",
    [{ name: "rev" }, { name: "cwd" }],
    function (a) {
      const args = a.rev ? ["diff", "-r", String(a.rev)] : ["diff"];
      const r = runJj(args, root(a));
      return { available: r.available, output: r.output, exit_code: r.exit_code, error: r.error };
    });
  helpers.def("vcs", "file_list", "Files touched by a revision.",
    [{ name: "rev" }, { name: "cwd" }],
    function (a) {
      const r = runJj(["diff", "--summary"].concat(a.rev ? ["-r", String(a.rev)] : []), root(a));
      return { available: r.available, files: linesOf(r.output), exit_code: r.exit_code };
    });
  helpers.def("vcs", "describe", "Set the change description (requires confirm=true).",
    [{ name: "message", required: true }, { name: "cwd" }, { name: "confirm" }],
    function (a) {
      if (a.confirm !== true) return [null, "vcs.describe: pass confirm=true to write the change description (AGENTS.md restriction 10)"];
      const r = runJj(["describe", "-m", String(a.message)], root(a));
      return r.exit_code === 0 ? { ok: true, output: r.output } : [null, "vcs.describe: " + (r.error || r.output)];
    });
  helpers.def("vcs", "new", "Start a new change (requires confirm=true).",
    [{ name: "message" }, { name: "cwd" }, { name: "confirm" }],
    function (a) {
      if (a.confirm !== true) return [null, "vcs.new: pass confirm=true to create a new change (AGENTS.md restriction 10)"];
      const args = a.message ? ["new", "-m", String(a.message)] : ["new"];
      const r = runJj(args, root(a));
      return r.exit_code === 0 ? { ok: true, output: r.output } : [null, "vcs.new: " + (r.error || r.output)];
    });
  helpers.def("vcs", "bookmark", "Create or move a bookmark (requires confirm=true).",
    [{ name: "name", required: true }, { name: "cwd" }, { name: "confirm" }],
    function (a) {
      if (a.confirm !== true) return [null, "vcs.bookmark: pass confirm=true to create a bookmark (AGENTS.md restriction 10)"];
      const r = runJj(["bookmark", "create", String(a.name)], root(a));
      return r.exit_code === 0 ? { ok: true, output: r.output } : [null, "vcs.bookmark: " + (r.error || r.output)];
    });
  helpers.def("vcs", "push", "Push to the remote (requires confirm=true).",
    [{ name: "bookmark" }, { name: "cwd" }, { name: "confirm" }],
    function (a) {
      if (a.confirm !== true) return [null, "vcs.push: pass confirm=true to push (AGENTS.md restriction 10/12)"];
      const args = a.bookmark ? ["git", "push", "--bookmark", String(a.bookmark)] : ["git", "push"];
      const r = runJj(args, root(a));
      return r.exit_code === 0 ? { ok: true, output: r.output } : [null, "vcs.push: " + (r.error || r.output)];
    });
  helpers.def("vcs", "available", "True when jj is installed on PATH.", [], function () {
    return runJj(["--version"], process.cwd(), 5000).available;
  });
})();