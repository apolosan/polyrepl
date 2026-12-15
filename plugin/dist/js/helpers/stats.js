// helpers/stats.js — descriptive statistics mirroring the Python `stats` pack.
(function () {
  const r2 = (n) => Math.round(n * 1000) / 1000;
  const nums = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "number" && Number.isFinite(x)) : []);
  const need = (v) => { const n = nums(v); return n.length === 0 ? [null, "stats: needs a non-empty array of finite numbers"] : [n, null]; };
  const sorted = (v) => nums(v).slice().sort((a, b) => a - b);
  const meanOf = (v) => v.reduce((s, x) => s + x, 0) / v.length;

  helpers.def("stats", "summary", "count/mean/median/stdev/min/max/sum of a sample.",
    [{ name: "xs", type: "array", required: true }],
    function (a) {
      const [v, e] = need(a.xs); if (e) return [v, e];
      const s = sorted(v);
      const m = meanOf(v);
      const mid = Math.floor(s.length / 2);
      return {
        count: v.length, mean: r2(m), median: s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2,
        stdev: s.length > 1 ? r2(Math.sqrt(v.reduce((acc, x) => acc + (x - m) * (x - m), 0) / (v.length - 1))) : 0,
        min: s[0], max: s[s.length - 1], sum: r2(v.reduce((acc, x) => acc + x, 0)),
      };
    });
  helpers.def("stats", "mean", "Arithmetic mean.", [{ name: "xs", type: "array", required: true }],
    function (a) { const [v, e] = need(a.xs); return e ? [v, e] : r2(meanOf(v)); });
  helpers.def("stats", "median", "Median value.", [{ name: "xs", type: "array", required: true }],
    function (a) { const [v, e] = need(a.xs); if (e) return [v, e]; const s = sorted(v); const mid = Math.floor(s.length / 2); return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2; });
  helpers.def("stats", "variance", "Sample variance (n-1).", [{ name: "xs", type: "array", required: true }],
    function (a) { const [v, e] = need(a.xs); if (e) return [v, e]; if (v.length < 2) return [null, "stats.variance: needs at least 2 numbers"]; const m = meanOf(v); return r2(v.reduce((acc, x) => acc + (x - m) * (x - m), 0) / (v.length - 1)); });
  helpers.def("stats", "stdev", "Sample standard deviation (n-1).", [{ name: "xs", type: "array", required: true }],
    function (a) { const [v, e] = need(a.xs); if (e) return [v, e]; if (v.length < 2) return [null, "stats.stdev: needs at least 2 numbers"]; const m = meanOf(v); return r2(Math.sqrt(v.reduce((acc, x) => acc + (x - m) * (x - m), 0) / (v.length - 1))); });
  helpers.def("stats", "quantile", "Linear-interpolated quantile (q in 0..1).",
    [{ name: "xs", type: "array", required: true }, { name: "q", type: "number", required: true }],
    function (a) {
      const [v, e] = need(a.xs); if (e) return [v, e];
      if (a.q < 0 || a.q > 1) return [null, "stats.quantile: q must be within 0..1"];
      const s = sorted(v);
      const pos = a.q * (s.length - 1);
      const lo = Math.floor(pos), hi = Math.ceil(pos);
      return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (pos - lo);
    });
  helpers.def("stats", "percentile", "Quantile expressed in percent (p in 0..100).",
    [{ name: "xs", type: "array", required: true }, { name: "p", type: "number", required: true }],
    function (a) { return helpers.stats.quantile({ xs: a.xs, q: a.p / 100 }); });
  helpers.def("stats", "zscore", "Standard score of every element (0 when stdev is 0).",
    [{ name: "xs", type: "array", required: true }],
    function (a) {
      const [v, e] = need(a.xs); if (e) return [v, e];
      const m = meanOf(v);
      const sd = v.length > 1 ? Math.sqrt(v.reduce((acc, x) => acc + (x - m) * (x - m), 0) / (v.length - 1)) : 0;
      return v.map((x) => (sd === 0 ? 0 : r2((x - m) / sd)));
    });
  helpers.def("stats", "normalize", "Min-max scaling into [0, 1] (constant arrays map to 0.5).",
    [{ name: "xs", type: "array", required: true }],
    function (a) {
      const [v, e] = need(a.xs); if (e) return [v, e];
      const lo = Math.min.apply(null, v), hi = Math.max.apply(null, v);
      if (hi === lo) return v.map(() => 0.5);
      return v.map((x) => r2((x - lo) / (hi - lo)));
    });
  helpers.def("stats", "histogram", "Fixed-width bins [{lo, hi, count}] over the sample range.",
    [{ name: "xs", type: "array", required: true }, { name: "bins", type: "number" }],
    function (a) {
      const [v, e] = need(a.xs); if (e) return [v, e];
      const bins = Math.max(1, Math.floor(typeof a.bins === "number" ? a.bins : 10));
      const lo = Math.min.apply(null, v), hi = Math.max.apply(null, v);
      const width = hi === lo ? 1 : (hi - lo) / bins;
      const out = Array.from({ length: bins }, (_, i) => ({ lo: r2(lo + i * width), hi: r2(lo + (i + 1) * width), count: 0 }));
      for (const x of v) {
        const idx = hi === lo ? 0 : Math.min(bins - 1, Math.floor((x - lo) / width));
        out[idx].count += 1;
      }
      return out;
    });
  helpers.def("stats", "correl", "Pearson correlation between two equal-length samples.",
    [{ name: "xs", type: "array", required: true }, { name: "ys", type: "array", required: true }],
    function (a) {
      const x = nums(a.xs), y = nums(a.ys);
      if (x.length !== y.length) return [null, "stats.correl: samples must have equal length"];
      if (x.length < 2) return [null, "stats.correl: needs at least 2 points"];
      const mx = meanOf(x), my = meanOf(y);
      let num = 0, dx = 0, dy = 0;
      for (let i = 0; i < x.length; i += 1) {
        num += (x[i] - mx) * (y[i] - my);
        dx += (x[i] - mx) * (x[i] - mx);
        dy += (y[i] - my) * (y[i] - my);
      }
      if (dx === 0 || dy === 0) return 0;
      return r2(num / Math.sqrt(dx * dy));
    });
})();
