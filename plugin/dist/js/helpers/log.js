// helpers/log.js — structured JSON-line logging with secret redaction. Zero deps.
(function () {
  const nodeRequire = globalThis.require;
  const fs = nodeRequire("node:fs");
  const path = nodeRequire("node:path");
  const LF = String.fromCharCode(10);
  const REDACT_KEY = /(token|secret|password|passwd|api[_-]?key|apikey|authorization|cookie|credential|private|session|bearer)/i;
  const SECRET_VALUE = [
    /AKIA[0-9A-Z]{16}/,
    /gh[pousr]_[A-Za-z0-9]{20,}/,
    /xox[abprs]-[A-Za-z0-9-]{10,}/,
    /sk-[A-Za-z0-9]{20,}/,
    /eyJ[A-Za-z0-9._-]{20,}/,
  ];
  const REDACTED = "[redacted]";

  function redactValue(value, depth) {
    if (depth > 6) return "[depth-limit]";
    if (typeof value === "string") {
      let out = value;
      for (const re of SECRET_VALUE) out = out.replace(new RegExp(re.source, "g"), REDACTED);
      return out;
    }
    if (Array.isArray(value)) return value.map((v) => redactValue(v, depth + 1));
    if (value !== null && typeof value === "object") {
      const out = {};
      for (const key of Object.keys(value)) {
        out[key] = REDACT_KEY.test(key) ? REDACTED : redactValue(value[key], depth + 1);
      }
      return out;
    }
    return value;
  }

  function logPath() { return path.join(process.cwd(), ".agent", "jsrepl.log"); }

  function append(record) {
    try {
      fs.mkdirSync(path.dirname(logPath()), { recursive: true });
      fs.appendFileSync(logPath(), JSON.stringify(record) + LF, "utf8");
    } catch { /* logging must never break a turn */ }
  }

  function emit(level, message, meta) {
    const record = {
      ts: new Date().toISOString(),
      level: String(level || "info"),
      message: redactValue(String(message === undefined ? "" : message), 0),
      meta: meta === undefined ? {} : redactValue(meta, 0),
    };
    append(record);
    return record;
  }

  helpers.def("log", "emit", "Append one structured JSON log line (message + meta redacted).",
    [{ name: "level" }, { name: "message", required: true }, { name: "meta" }],
    function (a) { return emit(a.level, a.message, a.meta); });
  helpers.def("log", "info", "Log at level info.",
    [{ name: "message", required: true }, { name: "meta" }],
    function (a) { return emit("info", a.message, a.meta); });
  helpers.def("log", "warn", "Log at level warn.",
    [{ name: "message", required: true }, { name: "meta" }],
    function (a) { return emit("warn", a.message, a.meta); });
  helpers.def("log", "error", "Log at level error.",
    [{ name: "message", required: true }, { name: "meta" }],
    function (a) { return emit("error", a.message, a.meta); });
  helpers.def("log", "debug", "Log at level debug.",
    [{ name: "message", required: true }, { name: "meta" }],
    function (a) { return emit("debug", a.message, a.meta); });
  helpers.def("log", "redact", "Redact secret-looking keys/values of any JS value.",
    [{ name: "value", required: true }],
    function (a) { return redactValue(helpers.unwrap(a.value, "value"), 0); });
  helpers.def("log", "path", "Absolute path of the JSREPL log file.", [], function () { return logPath(); });
  helpers.def("log", "tail", "Last n log lines as records (default 20, max 500).",
    [{ name: "n" }],
    function (a) {
      const raw = helpers.unwrap(a.n, "n");
      const n = typeof raw === "number" && raw > 0 ? Math.min(Math.floor(raw), 500) : 20;
      let text = "";
      try { text = fs.readFileSync(logPath(), "utf8"); } catch { return []; }
      const rows = text.split(LF).filter((l) => l.trim().length > 0);
      return rows.slice(Math.max(0, rows.length - n)).map(function (l) {
        try { return JSON.parse(l); } catch { return { raw: l }; }
      });
    });
})();