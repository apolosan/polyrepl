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
