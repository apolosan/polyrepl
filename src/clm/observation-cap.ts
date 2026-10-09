// src/clm/observation-cap.ts
// RF-CLM-042: observation cap (limit agent_start observations per turn).
export const OBSERVATION_CAP = 5;

const byTurn = new Map<string, string[]>();

export function _resetForTests(): void {
  byTurn.clear();
}

export function recordObservation(turnId: string, observation: string): void {
  const list = byTurn.get(turnId) ?? [];
  list.push(observation);
  byTurn.set(turnId, list);
}

export function getObservationCount(turnId: string): number {
  return (byTurn.get(turnId) ?? []).length;
}

export function getObservations(turnId: string): string[] {
  const list = byTurn.get(turnId) ?? [];
  // Return newest first, capped at OBSERVATION_CAP
  return list.slice(-OBSERVATION_CAP).reverse();
}

export function clearObservations(turnId: string): void {
  byTurn.delete(turnId);
}
