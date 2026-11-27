// helpers/framework.js — registry + dispatcher + discovery surface.
// RF-01. Pure JS, no require calls.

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
      // Packs may mark an error as fatal (see assertion.js): those MUST reach the
      // caller as a real exception — a test primitive that swallows its own
      // failure would silently pass.
      if (e && e.jsreplFatal === true) throw e;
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
      // RF-HLP-CORE-09: a missing required param is reported, never turned into a silent wrong answer.
      for (const p of params) {
        if (p.required && (callArgs[p.name] === undefined || callArgs[p.name] === null)) {
          return [null, "missing required param '" + p.name + "' for " + spec.name];
        }
      }
      // Pass-through: the helper decides whether to return a raw value or a tuple.
      return safeCall(spec.fn, callArgs);
    };
    helpers._packs[spec.pack][shortName] = wrapped;
    helpers[spec.pack][shortName] = wrapped;
  };

  /** Tolerates both call styles for SINGLE-param helpers without touching the
   *  dispatch rules: helpers.csv.parse(text) and helpers.csv.parse({ text }).
   *  Packs that opt in declare their one param WITHOUT a type so validate()
   *  lets the envelope through, then unwrap it here. */
  helpers.unwrap = function (value, name) {
    if (value !== null && typeof value === "object" && !Array.isArray(value) &&
        Object.prototype.hasOwnProperty.call(value, name)) {
      return value[name];
    }
    return value;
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
