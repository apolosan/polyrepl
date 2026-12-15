// helpers/random.js — reproducible sampling on top of node:crypto. Zero deps.
(function () {
  const nodeRequire = globalThis.require;
  const crypto = nodeRequire("node:crypto");
  const TWO32 = 4294967296;
  let seededState = null;

  /** xorshift32 — deterministic when seeded, crypto-backed otherwise. */
  function unit() {
    if (seededState === null) return crypto.randomInt(0, TWO32) / TWO32;
    let x = seededState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    seededState = x | 0;
    return (x >>> 0) / TWO32;
  }
  const toArray = (v) => (Array.isArray(v) ? v : []);

  helpers.def("random", "seed", "Seed the PRNG for reproducible sequences (null restores crypto randomness).",
    [{ name: "value" }],
    function (a) {
      const v = helpers.unwrap(a.value, "value");
      seededState = (v === null || v === undefined) ? null : (Math.floor(Number(v)) | 0) || 1;
      return seededState !== null;
    });
  helpers.def("random", "int", "Uniform integer in the closed range [min, max].",
    [{ name: "min", type: "number", required: true }, { name: "max", type: "number", required: true }],
    function (a) {
      if (!Number.isFinite(a.min) || !Number.isFinite(a.max) || a.max < a.min) return [null, "random.int: need numbers with max >= min"];
      const lo = Math.ceil(a.min), hi = Math.floor(a.max);
      if (seededState === null) return crypto.randomInt(lo, hi + 1);
      return lo + Math.floor(unit() * (hi - lo + 1));
    });
  helpers.def("random", "float", "Uniform float in [min, max) (defaults 0..1).",
    [{ name: "min" }, { name: "max" }],
    function (a) {
      const lo = typeof a.min === "number" ? a.min : 0;
      const hi = typeof a.max === "number" ? a.max : 1;
      return lo + unit() * (hi - lo);
    });
  helpers.def("random", "uuid", "RFC-4122 version 4 UUID (crypto source).", [], function () { return crypto.randomUUID(); });
  helpers.def("random", "choice", "One uniformly chosen element.",
    [{ name: "array", type: "array", required: true }],
    function (a) {
      if (a.array.length === 0) return [null, "random.choice: empty array"];
      return a.array[Math.floor(unit() * a.array.length)];
    });
  helpers.def("random", "shuffle", "New array with the elements shuffled (Fisher-Yates).",
    [{ name: "array", required: true }],
    function (a) {
      const src = toArray(helpers.unwrap(a.array, "array"));
      const out = src.slice();
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(unit() * (i + 1));
        const t = out[i]; out[i] = out[j]; out[j] = t;
      }
      return out;
    });
  helpers.def("random", "sample", "k distinct elements without replacement.",
    [{ name: "array", type: "array", required: true }, { name: "k", type: "number", required: true }],
    function (a) {
      if (a.k > a.array.length) return [null, "random.sample: k (" + a.k + ") exceeds array length (" + a.array.length + ")"];
      if (a.k < 0) return [null, "random.sample: k must be >= 0"];
      const pool = a.array.slice();
      const out = [];
      for (let i = 0; i < a.k; i += 1) {
        const j = Math.floor(unit() * pool.length);
        out.push(pool.splice(j, 1)[0]);
      }
      return out;
    });
  helpers.def("random", "bytes", "Random bytes as hex (alias of crypto.random_bytes).",
    [{ name: "n", type: "number", required: true }],
    function (a) { return crypto.randomBytes(Math.max(1, Math.min(1024, Math.floor(a.n)))).toString("hex"); });
})();