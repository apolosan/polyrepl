// helpers/rlm_pack.js — recursive sub-LLM entry points. The HOST owns the transport,
// so this pack delegates to an injected bridge and degrades to an explicit tuple.
(function () {
  function bridge() {
    const g = globalThis;
    if (typeof g.__POLYREPL_LLM_QUERY__ === "function") return g.__POLYREPL_LLM_QUERY__;
    if (typeof g.llm_query === "function") return g.llm_query;
    return null;
  }

  async function ask(prompt, opts) {
    if (typeof prompt !== "string" || prompt.length === 0) return [null, "rlm_pack: prompt must be a non-empty string"];
    const fn = bridge();
    if (!fn) return [null, "rlm_pack: no host LLM bridge in this session (the JSREPL host injects globalThis.llm_query; sub-LLM calls from JS are unavailable until then)"];
    try {
      const out = await fn(prompt, opts || {});
      if (out === undefined || out === null) return [null, "rlm_pack: host bridge returned no text"];
      return [typeof out === "string" ? out : String(out), null];
    } catch (e) {
      return [null, "rlm_pack: host bridge failed: " + String(e && e.message ? e.message : e)];
    }
  }

  helpers.def("rlm_pack", "llm_query", "Ask the host sub-LLM a single question. Returns [text, error].",
    [{ name: "prompt", required: true }, { name: "options" }],
    async function (a) { return ask(helpers.unwrap(a.prompt, "prompt"), a.options); });
  helpers.def("rlm_pack", "rlm_query", "Recursive query over a context slice (host-owned transport).",
    [{ name: "prompt", required: true }, { name: "context" }, { name: "options" }],
    async function (a) {
      const prompt = helpers.unwrap(a.prompt, "prompt");
      const enriched = a.context === undefined ? prompt : prompt + String.fromCharCode(10, 10) + "CONTEXT:" + String.fromCharCode(10) + String(a.context).slice(0, 200000);
      return ask(enriched, a.options);
    });
  helpers.def("rlm_pack", "available", "True when a host LLM bridge is attached to this session.", [], function () {
    return bridge() !== null;
  });
  helpers.def("rlm_pack", "attach", "Attach a host implementation (used by the polyrepl host).",
    [{ name: "fn", type: "function", required: true }],
    function (a) { globalThis.__POLYREPL_LLM_QUERY__ = a.fn; return true; });
})();