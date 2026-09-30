// helpers/index.js — single self-contained IIFE; mirrors src/lua/helpers.lua dependency order.
// Loaded by bridge at startup; registers all packs on globalThis.helpers.

// framework.js
(function () {
  const helpers = globalThis.helpers = (globalThis.helpers || {});
  helpers._registry = {};
  helpers._packs = {};

  // Calls the helper and returns its result untouched.
  // Helpers decide themselves whether to return a raw value (path.basename, json.encode,
  // state.get, time.now, ...) or a `[value, error]` tuple (fs.read_file, sh.run, ...).
  // Errors thrown by the helper surface to the caller as plain values too (the
  // helpers themselves should normally return tuples instead of throwing).
  function safeCall(fn, args) {
    try {
      return fn(args || {});
    } catch (e) {
      return [null, String(e && e.message ? e.message : e)];
    }
  }

  function validate(spec, args) {
    const params = spec.params || [];
    const a = args || {};
    for (const p of params) {
      if (a[p.name] === undefined || a[p.name] === null) {
        if (p.required) return [false, "missing required param '" + p.name + "' for " + spec.name];
      } else if (p.type && typeof a[p.name] !== p.type) {
        return [false, "param '" + p.name + "' must be " + p.type + ", got " + typeof a[p.name]];
      }
    }
    return [true, null];
  }

  helpers.register = function (spec) {
    if (!spec || typeof spec.name !== "string") throw new Error("helper spec requires name");
    if (typeof spec.fn !== "function") throw new Error("helper spec requires fn");
    if (typeof spec.pack !== "string") throw new Error("helper spec requires pack");
    if (helpers._registry[spec.name]) throw new Error("helper already registered: " + spec.name);
    helpers._registry[spec.name] = spec;
    // Maintain BOTH a top-level pack namespace (`helpers.fs.read_file`) and the
    // canonical `_packs` map (`helpers._packs.fs.read_file`). The top-level
    // shortcut is what user code reads (`helpers.fs.exists(p)`); `_packs` is
    // kept for parity with the Lua/Python helpers contract.
    if (!helpers._packs[spec.pack]) helpers._packs[spec.pack] = {};
    if (!helpers[spec.pack]) helpers[spec.pack] = {};
    const shortName = spec.name.slice(spec.pack.length + 1);
    // Wrapper accepts BOTH object args (`helpers.fs.read_file({path:p})`) and
    // positional args (`helpers.fs.read_file(p)`). When called with positional
    // args, they are mapped onto `spec.params` by name. When the single param
    // is declared as `array` or `object` and multiple args are passed, the args
    // are spread as the value (varargs → array elements).
    //
    // Returns are unwrapped following the polyrepl tuple contract:
    //   [v, null] | [v, undefined] | [v, 0]  → return v   (success)
    //   [v, e]    where e is truthy string   → throw new Error(e) (error)
    //   [stdout, code]  where code !== 0     → return code  (sh.run exit-code on failure)
    //   any other raw value                  → return as-is
    const wrapped = function () {
      const args = Array.prototype.slice.call(arguments);
      const params = spec.params || [];
      let callArgs;
      if (params.length === 1 && args.length === 1) {
        // Single param + single arg: the arg IS the value, mapped onto the param name.
        // Examples: `helpers.json.encode({a:1})` → {value:{a:1}};
        //          `helpers.fs.read_file("/x")` → {path:"/x"}.
        callArgs = { [params[0].name]: args[0] };
      } else if (params.length === 1 && args.length > 1 &&
                 (params[0].type === "array" || params[0].type === "object")) {
        // Varargs for a single array/object param: spread as elements.
        // Example: `helpers.path.join("a","b","c")` → {parts:["a","b","c"]}.
        callArgs = { [params[0].name]: args };
      } else if (params.length > 1 && args.length === 1 &&
                 args[0] && typeof args[0] === "object" && !Array.isArray(args[0])) {
        // Multi-param + single object: pass through as named args.
        callArgs = args[0];
      } else if (params.length > 1) {
        // Multi-param + multiple positional: map by index.
        callArgs = {};
        for (let i = 0; i < params.length; i++) callArgs[params[i].name] = args[i];
      } else {
        callArgs = {};
      }
      // Pass-through: the helper decides whether to return a raw value or a tuple.
      return safeCall(spec.fn, callArgs);
    };
    helpers._packs[spec.pack][shortName] = wrapped;
    helpers[spec.pack][shortName] = wrapped;
  };

  helpers.def = function (pack, name, summary, params, fn) {
    helpers.register({ pack, name: pack + "." + name, summary, params, fn });
  };

  helpers.call = function (name, args) {
    const spec = helpers._registry[name];
    if (!spec) return [null, "unknown helper '" + name + "'; run helpers.list()"];
    const [ok, err] = validate(spec, args);
    if (!ok) return [null, err];
    return safeCall(spec.fn, args);
  };

  helpers.list = function () {
    const out = [];
    for (const name of Object.keys(helpers._registry).sort()) {
      const s = helpers._registry[name];
      out.push({ name, pack: s.pack, summary: s.summary || "", params: s.params || [] });
    }
    return out;
  };

  helpers.search = function (kw) {
    const k = String(kw || "").toLowerCase();
    return helpers.list().filter(function (h) {
      return h.name.toLowerCase().includes(k) || h.summary.toLowerCase().includes(k);
    });
  };

  helpers.help = function (name) {
    const s = helpers._registry[name];
    if (!s) return "unknown helper '" + name + "'";
    let out = "[" + s.name + "] " + (s.summary || "");
    for (const p of s.params || []) {
      out += "\n  - " + p.name + ": " + (p.type || "any") + (p.required ? " (required)" : " (optional)");
    }
    return out;
  };

  helpers.catalog = function () {
    const lines = [];
    let lastPack = null;
    for (const h of helpers.list()) {
      if (h.pack !== lastPack) {
        lastPack = h.pack;
        lines.push("[" + h.pack + "]");
      }
      lines.push("  " + h.name + " - " + (h.summary || ""));
    }
    return lines.join("\n");
  };
})();


// fs.js
(function () {
  const nodeRequire = globalThis.require;
  const fs = nodeRequire("node:fs");
  const path = nodeRequire("node:path");

  helpers.def("fs", "read_file", "Read a UTF-8 text file. Returns [content, error] tuple.",
    [{ name: "path", type: "string", required: true }],
    function (a) {
      try {
        return [fs.readFileSync(a.path, "utf8"), null];
      } catch (e) {
        return [null, String(e && e.message ? e.message : e)];
      }
    });

  helpers.def("fs", "write_file", "Write a UTF-8 text file. Returns true on success.",
    [{ name: "path", type: "string", required: true }, { name: "text", type: "string", required: true }],
    function (a) {
      try {
        fs.writeFileSync(a.path, a.text, "utf8");
        return true;
      } catch (e) {
        throw new Error(String(e && e.message ? e.message : e));
      }
    });

  helpers.def("fs", "exists", "True if a path exists on disk.",
    [{ name: "path", type: "string", required: true }],
    function (a) {
      try { return fs.existsSync(a.path); } catch { return false; }
    });

  helpers.def("fs", "ls", "Sorted list of file names in a directory (empty list if missing).",
    [{ name: "path", type: "string", required: true }],
    function (a) {
      try { return fs.readdirSync(a.path).sort(); } catch { return []; }
    });

  helpers.def("fs", "mkdir_p", "Create a directory recursively. Returns true.",
    [{ name: "path", type: "string", required: true }],
    function (a) {
      try { fs.mkdirSync(a.path, { recursive: true }); return true; }
      catch (e) { throw new Error(String(e && e.message ? e.message : e)); }
    });
})();


// path.js
(function () {
  const helpers = globalThis.helpers;
  const path = globalThis.require("node:path");

  helpers.def("path", "join", "Join parts and normalize separators.",
    [{ name: "parts", type: "object", required: true }],
    function (a) { return path.join(...(a.parts || [])); });

  helpers.def("path", "basename", "Last component of a path.",
    [{ name: "path", type: "string", required: true }],
    function (a) { return path.basename(a.path); });

  helpers.def("path", "dirname", "Directory part of a path.",
    [{ name: "path", type: "string", required: true }],
    function (a) { return path.dirname(a.path); });

  helpers.def("path", "is_absolute", "True when the path starts with '/'.",
    [{ name: "path", type: "string", required: true }],
    function (a) { return path.isAbsolute(a.path); });

  helpers.def("path", "resolve", "Resolve a path to absolute.",
    [{ name: "path", type: "string", required: true }],
    function (a) { return path.resolve(a.path); });
})();


// json.js
(function () {
  const helpers = globalThis.helpers;

  function encode(v) {
    try { return JSON.stringify(v); } catch (e) { return null; }
  }
  function decode(s) {
    try { return [JSON.parse(s), null]; }
    catch (e) { return [null, "invalid JSON: " + (e.message || e)]; }
  }

  helpers.def("json", "encode", "Encode a JS value to a JSON string (returns null on error).",
    [{ name: "value", type: "object" }], function (a) { return encode(a.value); });

  helpers.def("json", "decode", "Decode a JSON string. Returns [value, error] tuple.",
    [{ name: "text", type: "string", required: true }], function (a) { return decode(a.text); });

  helpers.def("json", "pretty", "Pretty-print a JSON string (null on invalid input).",
    [{ name: "text", type: "string", required: true }],
    function (a) {
      const [v] = decode(a.text);
      if (v === null) return null;
      return JSON.stringify(v, null, 2);
    });
})();


// text.js
(function () {
  const helpers = globalThis.helpers;

  function lines(s) {
    if (s === undefined || s === null) return [];
    return String(s).split(/\r?\n/);
  }

  helpers.def("text", "lines", "Split a string into lines (empty array for empty/null input).",
    [{ name: "text", type: "string", required: true }], function (a) { return lines(a.text); });

  helpers.def("text", "peek", "First N lines + total count annotation.",
    [{ name: "text", type: "string", required: true }, { name: "n", type: "number", required: true }],
    function (a) {
      const ls = lines(a.text);
      const n = Math.max(0, Math.floor(a.n));
      const head = ls.slice(0, n).join("\n");
      return ls.length > n ? head + "\n... (" + ls.length + " lines total)" : head;
    });

  helpers.def("text", "truncate", "Truncate text to max bytes with annotation.",
    [{ name: "text", type: "string", required: true }, { name: "max", type: "number", required: true }],
    function (a) {
      const s = String(a.text);
      const max = Math.max(0, Math.floor(a.max));
      if (s.length <= max) return s;
      return s.slice(0, max) + "\n...[truncated " + max + "/" + s.length + " bytes]";
    });

  helpers.def("text", "url_encode", "Percent-encode a string for URLs.",
    [{ name: "text", type: "string", required: true }],
    function (a) { return encodeURIComponent(String(a.text)); });
})();


// time.js
(function () {
  const helpers = globalThis.helpers;

  helpers.def("time", "now", "Current UTC time as ISO-8601 string (no millis).", [], function () {
    return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  });

  helpers.def("time", "sleep_ms", "Sleep N milliseconds (bounded 1..60000). Returns true.",
    [{ name: "ms", type: "number", required: true }],
    function (a) {
      const ms = Math.max(1, Math.min(Math.floor(Number(a.ms)), 60000));
      const end = Date.now() + ms;
      while (Date.now() < end) { /* sync sleep */ }
      return true;
    });
})();


// sh.js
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


// state.js
(function () {
  const helpers = globalThis.helpers;

  function _state() {
    if (!globalThis.AGENT_STATE) globalThis.AGENT_STATE = {};
    return globalThis.AGENT_STATE;
  }

  helpers.def("state", "get", "Read a key from AGENT_STATE (null when missing).",
    [{ name: "key", type: "string", required: true }],
    function (a) {
      const v = _state()[a.key];
      return v === undefined ? null : v;
    });

  helpers.def("state", "set", "Write a key into AGENT_STATE. Returns true.",
    [{ name: "key", type: "string", required: true }, { name: "value", type: "object", required: true }],
    function (a) {
      _state()[a.key] = a.value;
      return true;
    });

  helpers.def("state", "keys", "Sorted array of keys currently in AGENT_STATE.",
    [], function () { return Object.keys(_state()).sort(); });

  helpers.def("state", "values", "Array of values currently in AGENT_STATE.",
    [], function () { return Object.values(_state()); });

  helpers.def("state", "delete", "Delete a key from AGENT_STATE. Returns true if key existed.",
    [{ name: "key", type: "string", required: true }],
    function (a) {
      const had = a.key in _state();
      delete _state()[a.key];
      return had;
    });
})();


