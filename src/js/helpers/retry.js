// helpers/retry.js — bounded retries with exponential backoff and jitter. Zero deps.
(function () {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function delaysFor(attempts, baseMs, maxMs, factor, jitter) {
    const out = [];
    for (let i = 0; i < attempts; i += 1) {
      const raw = baseMs * Math.pow(factor, i);
      const capped = Math.min(raw, maxMs);
      const jit = jitter > 0 ? capped * (1 - jitter + Math.random() * jitter * 2) : capped;
      out.push(Math.max(0, Math.round(jit)));
    }
    return out;
  }

  helpers.def("retry", "backoff_delays", "Delay schedule for n attempts (exponential, capped at max_ms).",
    [{ name: "attempts", type: "number", required: true }, { name: "base_ms" }, { name: "max_ms" }, { name: "factor" }, { name: "jitter" }],
    function (a) {
      const attempts = Math.max(1, Math.min(20, Math.floor(a.attempts)));
      return delaysFor(attempts, a.base_ms === undefined ? 50 : a.base_ms, a.max_ms === undefined ? 2000 : a.max_ms,
        a.factor === undefined ? 2 : a.factor, a.jitter === undefined ? 0 : a.jitter);
    });

  helpers.def("retry", "sleep", "Promise-based sleep in milliseconds.",
    [{ name: "ms", type: "number", required: true }],
    async function (a) { await sleep(Math.max(0, a.ms)); return true; });

  helpers.def("retry", "call", "Call a function with bounded retries. Returns {ok, result|error, attempts, delays} — never throws.",
    [{ name: "options" }, { name: "fn", type: "function", required: true }],
    async function (a) {
      const o = a.options && typeof a.options === "object" ? a.options : {};
      const attempts = Math.max(1, Math.min(20, Math.floor(o.attempts === undefined ? 3 : o.attempts)));
      const baseMs = o.base_ms === undefined ? 50 : o.base_ms;
      const maxMs = o.max_ms === undefined ? 2000 : o.max_ms;
      const factor = o.factor === undefined ? 2 : o.factor;
      const jitter = o.jitter === undefined ? 0 : o.jitter;
      const delays = delaysFor(attempts, baseMs, maxMs, factor, jitter);
      let lastError = "";
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
          const result = await a.fn(attempt);
          return { ok: true, result, attempts: attempt, delays: delays.slice(0, attempt - 1), error: null };
        } catch (e) {
          lastError = String(e && e.message ? e.message : e);
          if (attempt < attempts) await sleep(delays[attempt - 1]);
        }
      }
      return { ok: false, result: null, error: lastError, attempts, delays: delays.slice(0, attempts - 1) };
    });
})();