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
