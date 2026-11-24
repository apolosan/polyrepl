// RF-ACTION-TPUT-01..03: the deterministic [REFLECTION] `action:` line (single spec for both paths).
export interface ActionLineInput {
  label: string;
  ok: boolean;
  inputBytes: number;
  outputBytes: number;
  durationMs: number;
}

import { formatActionLineViaCoreSync } from "../wasm/sync-ops.js";

const UNITS = ["B/s", "KB/s", "MB/s", "GB/s"] as const;

/** RF-ACTION-TPUT-02: adaptive unit, 1 KB = 1024 B; B/s whole, others 2 decimals; GB/s is the cap. */
export function formatThroughput(bytesPerSec: number): string {
  let i = 0;
  let v = bytesPerSec;
  while (i < UNITS.length - 1 && Math.round(v * (i === 0 ? 1 : 100)) / (i === 0 ? 1 : 100) >= 1024) {
    v /= 1024;
    i++;
  }
  return `${i === 0 ? Math.round(v) : v.toFixed(2)} ${UNITS[i]}`;
}

/** Throughput = INPUT bytes / execution time; omitted when time is not positive-finite. */
export function formatActionLine(a: ActionLineInput): string {
  return formatActionLineViaCoreSync(a) ?? formatActionLineSpec(a);
}

/** The executable specification (and the fallback when the core is cold or defers). */
function formatActionLineSpec(a: ActionLineInput): string {
  const valid = a.durationMs >= 1 && Number.isFinite(a.durationMs) && Number.isFinite(a.inputBytes);
  const ms = Number.isFinite(a.durationMs) ? a.durationMs : 0;
  const head = `action: ${a.label} → ${a.ok ? "ok" : "error"} · out ${a.outputBytes}B (${ms}ms)`;
  return valid ? `${head} · ${formatThroughput((a.inputBytes * 1000) / a.durationMs)}` : head;
}
