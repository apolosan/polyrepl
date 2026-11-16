// src/repl/narrative-profile.ts
//
// RF-3120 (I11): the per-model narrative latency/success profile, process lifetime. It drives the
// hedge delay (RF-3121) and demotes failing models in the fallback ranking (RF-3119). Pure in-memory
// state: a sliding window of the most recent attempts per `provider/id` key.
const WINDOW = 50;
const MIN_SAMPLES = 5;
const samples = new Map<string, Array<{ ms: number; ok: boolean }>>();

/** Record one finished narrative attempt of a model. */
export function recordNarrativeAttempt(key: string, sample: { ms: number; ok: boolean }): void {
  if (!Number.isFinite(sample.ms) || sample.ms < 0) return;
  const xs = samples.get(key) ?? [];
  xs.push(sample);
  if (xs.length > WINDOW) xs.splice(0, xs.length - WINDOW);
  samples.set(key, xs);
}

/** Nearest-rank latency percentile (`p` in (0, 1]); undefined below MIN_SAMPLES. */
export function narrativeLatencyPercentile(key: string, p: number): number | undefined {
  const xs = samples.get(key);
  if (!xs || xs.length < MIN_SAMPLES) return undefined;
  const sorted = xs.map((x) => x.ms).sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

/** Share of successful attempts; undefined below MIN_SAMPLES. */
export function narrativeSuccessRate(key: string): number | undefined {
  const xs = samples.get(key);
  if (!xs || xs.length < MIN_SAMPLES) return undefined;
  return xs.filter((x) => x.ok).length / xs.length;
}

/** Tests: forget every model. */
export function resetNarrativeProfileForTests(): void {
  samples.clear();
}
