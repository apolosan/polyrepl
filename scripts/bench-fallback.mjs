// RF-NARR-RES-06 micro-benchmark: WASM op vs the TypeScript spec (kept out of the suite).
import { narrativeFallbackViaCore } from "../src/wasm/ops.ts";
import { buildReflectionFallback } from "../src/repl/narrative-fallback.ts";
const input = { kind: "reflection", reason: "PROVIDER_ERROR: 429", status: "error", durationMs: 1234, bytes: 42, outputBytes: 7, stateDiff: "added=[alpha] removed=[]", actionLine: "action: js script → error · out 7B (1234ms) · 5.72 B/s", language: "js" };
const N = 2000;
const expected = buildReflectionFallback(input);
await narrativeFallbackViaCore(input);
let t0 = performance.now();
for (let i = 0; i < N; i++) buildReflectionFallback(input);
const tsMs = performance.now() - t0;
t0 = performance.now();
for (let i = 0; i < N; i++) await narrativeFallbackViaCore(input);
const wasmMs = performance.now() - t0;
console.log("per_call_ts_us=" + (tsMs*1000/N).toFixed(1) + " per_call_wasm_us=" + (wasmMs*1000/N).toFixed(1) + " equal=" + (expected === (await narrativeFallbackViaCore(input))));
