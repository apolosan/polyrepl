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
