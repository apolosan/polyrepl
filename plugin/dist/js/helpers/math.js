// helpers/math.js — numeric arrays: statistics, search, number theory. Zero deps.
(function () {
  const r2 = (n) => Math.round(n * 100) / 100;
  const isArr = (v) => Array.isArray(v);
  const nums = (v) => (isArr(v) ? v.filter((x) => typeof x === "number" && Number.isFinite(x)) : []);
  const need = (v) => (nums(v).length === 0 ? [null, "math: needs a non-empty array of finite numbers"] : [nums(v), null]);

  function sorted(v) { return nums(v).slice().sort((a, b) => a - b); }

  helpers.def("math", "sum", "Sum of the numeric elements.", [{ name: "array", type: "array", required: true }],
    function (a) { return nums(a.array).reduce((s, x) => s + x, 0); });
  helpers.def("math", "mean", "Arithmetic mean. Tuple error on an empty array.", [{ name: "array", type: "array", required: true }],
    function (a) { const [v, e] = need(a.array); return e ? [v, e] : v.reduce((s, x) => s + x, 0) / v.length; });
  helpers.def("math", "median", "Middle value (mean of the two middles when even).", [{ name: "array", type: "array", required: true }],
    function (a) {
      const [v, e] = need(a.array); if (e) return [v, e];
      const s = sorted(v); const m = Math.floor(s.length / 2);
      return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
    });
  helpers.def("math", "variance", "Sample variance (n-1).", [{ name: "array", type: "array", required: true }],
    function (a) {
      const [v, e] = need(a.array); if (e) return [v, e];
      if (v.length < 2) return [null, "math.variance: needs at least 2 numbers"];
      const m = v.reduce((s, x) => s + x, 0) / v.length;
      return r2(v.reduce((s, x) => s + (x - m) * (x - m), 0) / (v.length - 1));
    });
  helpers.def("math", "stdev", "Sample standard deviation (n-1).", [{ name: "array", type: "array", required: true }],
    function (a) {
      const [v, e] = need(a.array); if (e) return [v, e];
      if (v.length < 2) return [null, "math.stdev: needs at least 2 numbers"];
      const m = v.reduce((s, x) => s + x, 0) / v.length;
      return r2(Math.sqrt(v.reduce((s, x) => s + (x - m) * (x - m), 0) / (v.length - 1)));
    });
  helpers.def("math", "percentile", "Linear-interpolated percentile (p in 0..100).",
    [{ name: "array", type: "array", required: true }, { name: "p", type: "number", required: true }],
    function (a) {
      const [v, e] = need(a.array); if (e) return [v, e];
      if (a.p < 0 || a.p > 100) return [null, "math.percentile: p must be within 0..100"];
      const s = sorted(v);
      const pos = (a.p / 100) * (s.length - 1);
      const lo = Math.floor(pos), hi = Math.ceil(pos);
      return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (pos - lo);
    });
  helpers.def("math", "min", "Smallest numeric element.", [{ name: "array", type: "array", required: true }],
    function (a) { const [v, e] = need(a.array); return e ? [v, e] : Math.min.apply(null, v); });
  helpers.def("math", "max", "Largest numeric element.", [{ name: "array", type: "array", required: true }],
    function (a) { const [v, e] = need(a.array); return e ? [v, e] : Math.max.apply(null, v); });
  helpers.def("math", "mode", "Most frequent value (first when tied).", [{ name: "array", type: "array", required: true }],
    function (a) {
      const [v, e] = need(a.array); if (e) return [v, e];
      const counts = new Map();
      let best = v[0], bestN = 0;
      for (const x of v) { const c = (counts.get(x) || 0) + 1; counts.set(x, c); if (c > bestN) { bestN = c; best = x; } }
      return best;
    });
  helpers.def("math", "clamp", "Clamp a number into [lo, hi].",
    [{ name: "value", type: "number", required: true }, { name: "lo", type: "number", required: true }, { name: "hi", type: "number", required: true }],
    function (a) {
      if (a.hi < a.lo) return [null, "math.clamp: hi must be >= lo"];
      return Math.min(a.hi, Math.max(a.lo, a.value));
    });
  helpers.def("math", "round", "Round to n decimal places (default 2).",
    [{ name: "value", type: "number", required: true }, { name: "decimals", type: "number" }],
    function (a) {
      const f = Math.pow(10, a.decimals === undefined ? 2 : a.decimals);
      return Math.round(a.value * f) / f;
    });
  helpers.def("math", "range", "Array of integers [start, end) with step (defaults 0, n, 1).",
    [{ name: "start", type: "number", required: true }, { name: "end" }, { name: "step" }],
    function (a) {
      const end = a.end === undefined ? a.start : a.end;
      const start = a.end === undefined ? 0 : a.start;
      const step = a.step === undefined ? 1 : a.step;
      if (step === 0) return [null, "math.range: step must not be 0"];
      const out = [];
      if (step > 0) { for (let i = start; i < end; i += step) out.push(i); }
      else { for (let i = start; i > end; i += step) out.push(i); }
      return out;
    });
  helpers.def("math", "linspace", "n evenly spaced numbers in [start, stop].",
    [{ name: "start", type: "number", required: true }, { name: "stop", type: "number", required: true }, { name: "n", type: "number", required: true }],
    function (a) {
      if (a.n < 2) return [null, "math.linspace: n must be >= 2"];
      const step = (a.stop - a.start) / (a.n - 1);
      return Array.from({ length: a.n }, (_, i) => (i === a.n - 1 ? a.stop : a.start + step * i));
    });
  helpers.def("math", "gcd", "Greatest common divisor of two integers.",
    [{ name: "a", type: "number", required: true }, { name: "b", type: "number", required: true }],
    function (a) {
      let x = Math.abs(Math.trunc(a.a)), y = Math.abs(Math.trunc(a.b));
      while (y !== 0) { const t = x % y; x = y; y = t; }
      return x;
    });
  helpers.def("math", "lcm", "Least common multiple of two integers.",
    [{ name: "a", type: "number", required: true }, { name: "b", type: "number", required: true }],
    function (a) {
      let x = Math.abs(Math.trunc(a.a)), y = Math.abs(Math.trunc(a.b));
      if (x === 0 || y === 0) return 0;
      const g0 = x, g1 = y;
      let p = g0, q = g1;
      while (q !== 0) { const t = p % q; p = q; q = t; }
      return (g0 * g1) / p;
    });
  helpers.def("math", "is_prime", "Deterministic primality test for n < 2^53.",
    [{ name: "n", type: "number", required: true }],
    function (a) {
      const n = Math.trunc(a.n);
      if (n < 2) return false;
      if (n % 2 === 0) return n === 2;
      for (let i = 3; i * i <= n; i += 2) if (n % i === 0) return false;
      return true;
    });
  helpers.def("math", "factorize", "Prime factorisation as sorted factors.",
    [{ name: "n", type: "number", required: true }],
    function (a) {
      let n = Math.abs(Math.trunc(a.n));
      if (n < 2) return [];
      const factors = [];
      while (n % 2 === 0) { factors.push(2); n /= 2; }
      for (let i = 3; i * i <= n; i += 2) while (n % i === 0) { factors.push(i); n /= i; }
      if (n > 1) factors.push(n);
      return factors;
    });
  helpers.def("math", "dot", "Dot product of two equal-length arrays.",
    [{ name: "a", type: "array", required: true }, { name: "b", type: "array", required: true }],
    function (a) {
      if (a.a.length !== a.b.length) return [null, "math.dot: arrays must have equal length"];
      let s = 0;
      for (let i = 0; i < a.a.length; i += 1) s += a.a[i] * a.b[i];
      return s;
    });
  helpers.def("math", "norm", "Euclidean (L2) norm of a vector.", [{ name: "array", type: "array", required: true }],
    function (a) { const [v, e] = need(a.array); return e ? [v, e] : Math.sqrt(v.reduce((s, x) => s + x * x, 0)); });
  helpers.def("math", "cumsum", "Running total of the array.", [{ name: "array", type: "array", required: true }],
    function (a) {
      const [v, e] = need(a.array); if (e) return [v, e];
      let acc = 0; return v.map((x) => (acc += x));
    });
})();