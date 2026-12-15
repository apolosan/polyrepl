// helpers/pi.js — introspection of the live JSREPL helper surface and agent state.
(function () {
  helpers.def("pi", "packs", "Pack names with their helper counts.", [], function () {
    const counts = {};
    for (const name of Object.keys(helpers._registry)) {
      const pack = helpers._registry[name].pack;
      counts[pack] = (counts[pack] || 0) + 1;
    }
    return Object.keys(counts).sort().map(function (pack) { return ({ pack, helpers: counts[pack] }); });
  });
  helpers.def("pi", "helpers", "Helper names of one pack (all packs when omitted).",
    [{ name: "pack" }],
    function (a) {
      const pack = helpers.unwrap(a.pack, "pack");
      return helpers.list().filter(function (h) { return !pack || h.pack === pack; }).map(function (h) { return h.name; });
    });
  helpers.def("pi", "help", "Help text for one helper (summary + params).",
    [{ name: "name", required: true }],
    function (a) { return helpers.help(String(helpers.unwrap(a.name, "name"))); });
  helpers.def("pi", "catalog", "The full one-shot catalog text (what [HELPERS] shows).", [], function () { return helpers.catalog(); });
  helpers.def("pi", "search", "Search helpers by keyword.",
    [{ name: "query", required: true }, { name: "limit", type: "number" }],
    function (a) {
      const hits = helpers.search(String(helpers.unwrap(a.query, "query")));
      return typeof a.limit === "number" && a.limit > 0 ? hits.slice(0, a.limit) : hits;
    });
  helpers.def("pi", "state_keys", "Keys currently stored in AGENT_STATE.", [], function () {
    return Object.keys(globalThis.AGENT_STATE || {});
  });
  helpers.def("pi", "state_size", "Number of AGENT_STATE keys and the serialized byte size.", [], function () {
    const state = globalThis.AGENT_STATE || {};
    let bytes = 0;
    try { bytes = Buffer.byteLength(JSON.stringify(state), "utf8"); } catch { bytes = -1; }
    return { keys: Object.keys(state).length, bytes };
  });
  helpers.def("pi", "info", "Runtime facts: node version, cwd, pack count, helper count.", [], function () {
    return {
      node: process.versions.node, v8: process.versions.v8, platform: process.platform, arch: process.arch,
      cwd: process.cwd(), pid: process.pid,
      packs: Object.keys(helpers._packs || {}).length, helpers: helpers.list().length,
      state_keys: Object.keys(globalThis.AGENT_STATE || {}).length,
      uptime_s: Math.round(process.uptime()),
    };
  });
  helpers.def("pi", "now", "Current time as ISO string and epoch ms.", [], function () {
    const d = new Date();
    return { iso: d.toISOString(), epoch_ms: d.getTime() };
  });
  helpers.def("pi", "has", "True when a helper is registered (safe existence probe).",
    [{ name: "name", required: true }],
    function (a) { return Boolean(helpers._registry[String(helpers.unwrap(a.name, "name"))]); });
})();