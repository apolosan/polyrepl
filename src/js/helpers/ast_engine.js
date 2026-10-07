// helpers/ast_engine.js — JS syntax surface (the JS analogue of the Python ast_engine):
// syntax validation, dangerous-call scan and last-statement extraction. Zero deps.
(function () {
  const DANGEROUS = ["eval", "Function", "child_process", "exec", "execSync", "spawn", "spawnSync", "require", "process.exit"];
  const KEYWORD_BEFORE_REGEX = /(return|typeof|instanceof|in|of|new|delete|void|case|do|else|yield|await|throw)$/;

  function boundaryOf(code) {
    let depth = 0, boundary = -1, inStr = null;
    for (let i = 0; i < code.length; i += 1) {
      const c = code[i];
      if (inStr) { if (c === String.fromCharCode(92)) { i += 1; continue; } if (c === inStr) inStr = null; continue; }
      if (c === "\"" || c === "'" || c === String.fromCharCode(96)) { inStr = c; continue; }
      if (c === "(" || c === "[" || c === "{") { depth += 1; continue; }
      if (c === ")" || c === "]" || c === "}") { depth -= 1; continue; }
      if (c === ";" && depth === 0) boundary = i + 1;
    }
    return boundary;
  }

  helpers.def("ast_engine", "validate_syntax", "Parse-check JS source. Returns [ok, error|null].",
    [{ name: "code" }],
    function (a) {
      const code = String(helpers.unwrap(a.code, "code") === undefined ? "" : helpers.unwrap(a.code, "code"));
      try {
        // eslint-disable-next-line no-new-func
        new Function(code);
        return [true, null];
      } catch (e) { return [false, String(e && e.message ? e.message : e)]; }
    });
  helpers.def("ast_engine", "find_dangerous_calls", "Names of dangerous calls present in the source.",
    [{ name: "code" }],
    function (a) {
      const code = String(helpers.unwrap(a.code, "code") === undefined ? "" : helpers.unwrap(a.code, "code"));
      const hits = [];
      for (const name of DANGEROUS) {
        const re = new RegExp("(^|[^A-Za-z0-9_$.])" + name.replace(".", "[.]") + "\\s*[.(]", "m");
        if (re.test(code) && !hits.includes(name)) hits.push(name);
      }
      return hits;
    });
  helpers.def("ast_engine", "last_statement", "Text of the last top-level statement (REPL semantics).",
    [{ name: "code" }],
    function (a) {
      const code = String(helpers.unwrap(a.code, "code") === undefined ? "" : helpers.unwrap(a.code, "code"));
      const b = boundaryOf(code);
      return (b >= 0 ? code.slice(b) : code).trim();
    });
  helpers.def("ast_engine", "statement_count", "Number of top-level statements in the source.",
    [{ name: "code" }],
    function (a) {
      const code = String(helpers.unwrap(a.code, "code") === undefined ? "" : helpers.unwrap(a.code, "code"));
      return code.split(";").map(function (s) { return s.trim(); }).filter(function (s) { return s.length > 0; }).length;
    });
})();
