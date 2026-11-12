// src/clm/pressure.ts
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
// RF-CLM-028: pressure tracking (simple state machine).
// Pressure is derived from budget usage and is non-demoting (a high reading
// stays high even if usage drops, until reset).
export type PressureState = "low" | "medium" | "high" | "critical";

/** RF-CLM-028: usage% -> pressure state. Thresholds: <50 low, [50,75) medium, [75,90) high, >=90 critical. */
export function getPressure(usagePercent: number): PressureState {
  const u = Math.max(0, Math.min(100, usagePercent));
  if (u < 50) return "low";
  if (u < 75) return "medium";
  if (u < 90) return "high";
  return "critical";
}

/** RF-CLM-028: state machine; never demotes (high stays high until reset). */
export function nextState(current: PressureState, usagePercent: number): PressureState {
  const next = getPressure(usagePercent);
  // Rank order for non-demotion
  const rank: Record<PressureState, number> = { low: 0, medium: 1, high: 2, critical: 3 };
  return rank[next] >= rank[current] ? next : current;
}

/** RF-CLM-028: pressure-based compact trigger: high or critical. */
export function shouldCompactOnPressure(state: PressureState): boolean {
  return state === "high" || state === "critical";
}
