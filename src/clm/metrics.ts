// src/clm/metrics.ts
// RF-CLM-STATUS-METRICS: pure, side-effect-free metric extraction from a CLM
// snapshot. No I/O, no clock, no FS. The renderer (status-summary.ts) and the
// panel (polyrepl-panel.ts) both consume this helper so the metrics are
// computed ONCE per snapshot and never recomputed.
//
// SECURITY (R7 / RF-CLM-STATUS-04): this module NEVER returns block bodies.
// Only metadata + byte counts; bodies stay on the snapshot and are routed
// through redactBody when (and only when) exposed to sub-LLMs.

import type { ContextDocumentSnapshot } from './types.js';

export interface ClmMetrics {
  /** Sum of `Buffer.byteLength(b.body)` across every block in the snapshot. */
  managedBytes: number;
  /** `Buffer.byteLength(snapshot.text)` — the rendered document bytes that go into the LLM. */
  injectedBytes: number;
  /** Count of blocks where `protected === true`. */
  protectedBlocks: number;
  /** Compact role histogram, e.g. `{user: 1, assistant: 3, tool: 1}`. */
  rolesBreakdown: Record<string, number>;
}

/** Defensive default when the snapshot is absent (e.g. CLM is off or no turn has run). */
export function computeClmMetrics(snapshot: ContextDocumentSnapshot | undefined): ClmMetrics {
  const empty: ClmMetrics = {
    managedBytes: 0,
    injectedBytes: 0,
    protectedBlocks: 0,
    rolesBreakdown: {},
  };
  if (!snapshot || !Array.isArray(snapshot.blocks) || snapshot.blocks.length === 0) {
    // Even with no blocks, snapshot.text may still exist (rare empty doc); fall through.
    if (snapshot && typeof snapshot.text === 'string') {
      empty.injectedBytes = Buffer.byteLength(snapshot.text, 'utf8');
    }
    return empty;
  }
  let managed = 0;
  let protectedCount = 0;
  const roles: Record<string, number> = {};
  for (const b of snapshot.blocks) {
    managed += Buffer.byteLength(b?.body ?? '', 'utf8');
    if (b?.protected === true) protectedCount += 1;
    const role = String(b?.role ?? 'unknown');
    roles[role] = (roles[role] ?? 0) + 1;
  }
  return {
    managedBytes: managed,
    injectedBytes: Buffer.byteLength(snapshot.text ?? '', 'utf8'),
    protectedBlocks: protectedCount,
    rolesBreakdown: roles,
  };
}

/**
 * Compact byte-fraction string for the panel / status renderer.
 * Returns `"<n> B"` below 1 KB, `"<n>.<d> KB"` for 1 KB..1 MB, `"<n>.<d> MB"` above.
 * Never returns a precision above 1 decimal place (status surface, not telemetry).
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Render the roles breakdown into a compact `role:count, role:count` string.
 * Caps at 6 entries (the panel / text fit in 220 chars) and adds an `…` marker
 * when the cap is exceeded.
 */
export function formatRolesBreakdown(roles: Record<string, number>): string {
  const entries = Object.entries(roles)
    .filter(([, n]) => n > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return "—";
  const parts: string[] = [];
  for (let i = 0; i < entries.length && i < 6; i++) {
    const [role, count] = entries[i] as [string, number];
    parts.push(`${role}:${count}`);
  }
  if (entries.length > 6) parts.push("…");
  return parts.join(", ");
}