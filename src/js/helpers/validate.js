// helpers/validate.js — runtime schema validation (dependency-free zod subset).
(function () {
  const fatal = (message) => { const e = new Error(message); e.jsreplFatal = true; return e; };

  function typeOf(v) {
    if (v === null) return "null";
    if (Array.isArray(v)) return "array";
    return typeof v;
  }
  function checkNode(value, schema, path, errors) {
    const s = schema || {};
    if (s.type === "any" || !s.type) { /* unconstrained */ }
    else if (s.type === "integer") { if (typeof value !== "number" || !Number.isInteger(value)) errors.push({ path, message: "expected integer" }); }
    else if (s.type === "number") { if (typeof value !== "number" || Number.isNaN(value)) errors.push({ path, message: "expected number" }); }
    else if (s.type === "array") { if (!Array.isArray(value)) errors.push({ path, message: "expected array" }); }
    else if (s.type === "null") { if (value !== null) errors.push({ path, message: "expected null" }); }
    else if (typeOf(value) !== s.type) errors.push({ path, message: "expected " + s.type + ", got " + typeOf(value) });

    if (s.enum && Array.isArray(s.enum) && !s.enum.includes(value)) errors.push({ path, message: "value not in enum" });
    if (typeof value === "string") {
      if (typeof s.min === "number" && value.length < s.min) errors.push({ path, message: "shorter than " + s.min });
      if (typeof s.max === "number" && value.length > s.max) errors.push({ path, message: "longer than " + s.max });
      if (s.pattern) { try { if (!new RegExp(s.pattern).test(value)) errors.push({ path, message: "does not match pattern" }); } catch { errors.push({ path, message: "invalid pattern" }); } }
    }
    if (typeof value === "number") {
      if (typeof s.min === "number" && value < s.min) errors.push({ path, message: "below min " + s.min });
      if (typeof s.max === "number" && value > s.max) errors.push({ path, message: "above max " + s.max });
    }
    if (Array.isArray(value)) {
      if (typeof s.min === "number" && value.length < s.min) errors.push({ path, message: "fewer than " + s.min + " items" });
      if (typeof s.max === "number" && value.length > s.max) errors.push({ path, message: "more than " + s.max + " items" });
      if (s.items) value.forEach(function (item, i) { checkNode(item, s.items, path + "[" + i + "]", errors); });
    }
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      const props = s.properties || {};
      for (const key of s.required || []) {
        if (value[key] === undefined) errors.push({ path: key, message: "required property missing" });
      }
      for (const key of Object.keys(props)) {
        if (value[key] !== undefined) checkNode(value[key], props[key], path ? path + "." + key : key, errors);
      }
      if (s.additional === false) {
        for (const key of Object.keys(value)) if (!props[key]) errors.push({ path: key, message: "unexpected property" });
      }
    }
  }

  helpers.def("validate", "check", "Validate a value against a schema. Returns {ok, errors:[{path, message}]}.",
    [{ name: "value", required: true }, { name: "schema", required: true }],
    function (a) {
      const errors = [];
      checkNode(helpers.unwrap(a.value, "value"), a.schema, "", errors);
      return { ok: errors.length === 0, errors, count: errors.length };
    });
  helpers.def("validate", "assert", "Validate and throw a FATAL error when invalid (fails loudly).",
    [{ name: "value", required: true }, { name: "schema", required: true }],
    function (a) {
      const res = helpers.validate.check({ value: a.value, schema: a.schema });
      if (!res.ok) throw fatal("validate.assert failed: " + res.errors.map(function (e) { return e.path + " (" + e.message + ")"; }).join("; "));
      return true;
    });
  helpers.def("validate", "is_email", "True for a plausible email address.",
    [{ name: "value", required: true }],
    function (a) { return /^[^@\s]+@[^@\s.]+[.][^@\s]+$/.test(String(helpers.unwrap(a.value, "value"))); });
  helpers.def("validate", "is_url", "True for an absolute http(s) URL.",
    [{ name: "value", required: true }],
    function (a) {
      try { const u = new URL(String(helpers.unwrap(a.value, "value"))); return u.protocol === "http:" || u.protocol === "https:"; } catch { return false; }
    });
  helpers.def("validate", "is_uuid", "True for an RFC-4122 UUID (any version).",
    [{ name: "value", required: true }],
    function (a) { return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(String(helpers.unwrap(a.value, "value"))); });
  helpers.def("validate", "is_iso_date", "True for a YYYY-MM-DD date string.",
    [{ name: "value", required: true }],
    function (a) { return /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(String(helpers.unwrap(a.value, "value"))); });
  helpers.def("validate", "is_slug", "True for a lowercase dash-separated slug.",
    [{ name: "value", required: true }],
    function (a) { return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(String(helpers.unwrap(a.value, "value"))); });
  helpers.def("validate", "coerce", "Coerce common string inputs to their typed value or null.",
    [{ name: "value", required: true }],
    function (a) {
      const v = helpers.unwrap(a.value, "value");
      if (typeof v !== "string") return v;
      const t = v.trim();
      if (t === "") return "";
      if (/^-?[0-9]+$/.test(t)) return Number(t);
      if (/^-?[0-9]*[.][0-9]+$/.test(t)) return Number(t);
      if (t === "true") return true;
      if (t === "false") return false;
      if (t === "null") return null;
      return t;
    });
})();