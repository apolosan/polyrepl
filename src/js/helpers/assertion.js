// helpers/assertion.js — test primitives that fail loudly (node:assert parity).
// Failing assertions are marked fatal: framework safeCall re-throws them so a
// failed check can never be mistaken for a returned tuple.
(function () {
  function fatal(message) {
    const e = new Error(message);
    e.jsreplFatal = true;
    return e;
  }
  function show(v) {
    if (typeof v === "string") return JSON.stringify(v);
    try { return JSON.stringify(v); } catch { return String(v); }
  }
  function deepEq(a, b) {
    if (a === b) return true;
    if (typeof a !== typeof b) return false;
    if (a === null || b === null || typeof a !== "object") return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) { if (!Object.prototype.hasOwnProperty.call(b, k)) return false; if (!deepEq(a[k], b[k])) return false; }
    return true;
  }

  helpers.def("assertion", "ok", "Fail unless the value is truthy.",
    [{ name: "value" }, { name: "message" }],
    function (a) {
      if (!a.value) throw fatal(a.message || ("assertion.ok failed: got " + show(a.value)));
      return true;
    });
  helpers.def("assertion", "equal", "Fail unless actual === expected (strict).",
    [{ name: "actual" }, { name: "expected" }, { name: "message" }],
    function (a) {
      if (a.actual !== a.expected) throw fatal(a.message || ("assertion.equal failed: " + show(a.actual) + " !== " + show(a.expected)));
      return true;
    });
  helpers.def("assertion", "deep_equal", "Fail unless the two values are structurally equal.",
    [{ name: "actual" }, { name: "expected" }, { name: "message" }],
    function (a) {
      if (!deepEq(a.actual, a.expected)) throw fatal(a.message || ("assertion.deep_equal failed: " + show(a.actual) + " !== " + show(a.expected)));
      return true;
    });
  helpers.def("assertion", "throws", "Fail unless fn throws; an optional pattern must match the message.",
    [{ name: "fn", type: "function", required: true }, { name: "pattern" }, { name: "message" }],
    function (a) {
      let thrown = null;
      try { a.fn(); } catch (e) { thrown = e; }
      if (thrown === null) throw fatal(a.message || "assertion.throws failed: function did not throw");
      if (a.pattern) {
        const text = String(thrown && thrown.message ? thrown.message : thrown);
        const hit = a.pattern instanceof RegExp ? a.pattern.test(text) : text.includes(String(a.pattern));
        if (!hit) throw fatal("assertion.throws failed: message " + show(text) + " does not match " + String(a.pattern));
      }
      return true;
    });
  helpers.def("assertion", "match", "Fail unless the string matches a RegExp or contains a substring.",
    [{ name: "text", required: true }, { name: "pattern", required: true }, { name: "message" }],
    function (a) {
      const text = String(a.text);
      const hit = a.pattern instanceof RegExp ? a.pattern.test(text) : text.includes(String(a.pattern));
      if (!hit) throw fatal(a.message || ("assertion.match failed: " + show(text) + " does not match " + String(a.pattern)));
      return true;
    });
  helpers.def("assertion", "fail", "Always fail with the given message.",
    [{ name: "message" }],
    function (a) { throw fatal(a.message || "assertion.fail"); });
})();