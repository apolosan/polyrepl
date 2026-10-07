// helpers/traceback_format.js — clean rendering of JS errors (Python traceback_format parity).
(function () {
  function normalize(value) {
    const err = helpers.unwrap(value, "error");
    if (!err) return { message: "", stack: [] };
    if (typeof err === "string") return { message: err, stack: [] };
    const message = String(err.message === undefined ? err : err.message);
    const stack = typeof err.stack === "string"
      ? err.stack.split(String.fromCharCode(10)).slice(1).map(function (l) { return l.trim(); }).filter(function (l) { return l.length > 0; })
      : [];
    return { message, stack };
  }
  function stripPaths(line) {
    return line.replace(/\(([^()]*)\)$/, function (_m, p) {
      const parts = p.split("/");
      return "(" + parts.slice(-2).join("/") + ")";
    });
  }

  helpers.def("traceback_format", "format_exception", "Render an error as `Type: message` plus frames.",
    [{ name: "error" }, { name: "max_frames", type: "number" }, { name: "strip_paths" }],
    function (a) {
      const info = normalize(a.error);
      const max = typeof a.max_frames === "number" && a.max_frames > 0 ? a.max_frames : 20;
      const strip = a.strip_paths !== false;
      const head = "Error: " + info.message;
      const frames = info.stack.slice(0, max).map(function (l) { return "  at " + (strip ? stripPaths(l.replace(/^at\s+/, "")) : l); });
      return [head].concat(frames).join(String.fromCharCode(10));
    });
  helpers.def("traceback_format", "frames", "Stack frames of an error as separate strings.",
    [{ name: "error" }, { name: "max_frames", type: "number" }],
    function (a) {
      const info = normalize(a.error);
      const max = typeof a.max_frames === "number" && a.max_frames > 0 ? a.max_frames : 20;
      return info.stack.slice(0, max).map(function (l) { return l.replace(/^at\s+/, ""); });
    });
  helpers.def("traceback_format", "message", "Message only (works for strings and Error objects).",
    [{ name: "error" }],
    function (a) { return normalize(a.error).message; });
  helpers.def("traceback_format", "capture", "Run a function and return {ok, value|error, formatted}.",
    [{ name: "fn", type: "function", required: true }],
    function (a) {
      try { const value = a.fn(); return { ok: true, value, error: null, formatted: null }; }
      catch (e) { return { ok: false, value: null, error: String(e && e.message ? e.message : e), formatted: helpers.traceback_format.format_exception({ error: e }) }; }
    });
})();
