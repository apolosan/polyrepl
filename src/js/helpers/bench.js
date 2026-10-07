// helpers/bench.js — micro-benchmarks via node:perf_hooks. Zero deps.
(function () {
  const nodeRequire = globalThis.require;
  const perf = nodeRequire("node:perf_hooks");
  const n = (v) => Math.round(v * 1000) / 1000;

  function measure(iters, fn) {
    fn(); // warm-up keeps the first-call JIT out of the measurement
    const t0 = perf.performance.now();
    for (let i = 0; i < iters; i += 1) fn();
    const total = perf.performance.now() - t0;
    return { iters, total_ms: n(total), per_iter_ms: n(total / Math.max(1, iters)), ops_per_sec: n(iters / Math.max(0.000001, total / 1000)) };
  }

  helpers.def("bench", "now", "Monotonic high-resolution timestamp in milliseconds.", [], function () { return n(perf.performance.now()); });
  helpers.def("bench", "time", "Run fn iters times and report timing statistics.",
    [{ name: "options" }, { name: "fn", type: "function", required: true }],
    function (a) {
      const o = a.options && typeof a.options === "object" ? a.options : {};
      const iters = Math.max(1, Math.min(1e6, Math.floor(o.iters === undefined ? 100 : o.iters)));
      return measure(iters, a.fn);
    });
  helpers.def("bench", "compare", "Time two functions and report which one is faster.",
    [{ name: "options" }, { name: "fn_a", type: "function", required: true }, { name: "fn_b", type: "function", required: true }],
    function (a) {
      const o = a.options && typeof a.options === "object" ? a.options : {};
      const iters = Math.max(1, Math.min(1e6, Math.floor(o.iters === undefined ? 100 : o.iters)));
      const first = measure(iters, a.fn_a);
      const second = measure(iters, a.fn_b);
      return { a: first, b: second, faster: first.total_ms <= second.total_ms ? "a" : "b", ratio: n(Math.max(first.total_ms, second.total_ms) / Math.max(0.000001, Math.min(first.total_ms, second.total_ms))) };
    });
  helpers.def("bench", "memory", "Heap usage snapshot in MiB.", [], function () {
    const m = process.memoryUsage();
    return { rss_mb: n(m.rss / 1048576), heap_used_mb: n(m.heapUsed / 1048576) };
  });
})();