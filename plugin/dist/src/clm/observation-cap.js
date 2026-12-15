// src/clm/observation-cap.ts
// RF-CLM-042: observation cap (limit agent_start observations per turn).
export const OBSERVATION_CAP = 5;
const byTurn = new Map();
export function _resetForTests() {
    byTurn.clear();
}
export function recordObservation(turnId, observation) {
    const list = byTurn.get(turnId) ?? [];
    list.push(observation);
    byTurn.set(turnId, list);
}
export function getObservationCount(turnId) {
    return (byTurn.get(turnId) ?? []).length;
}
export function getObservations(turnId) {
    const list = byTurn.get(turnId) ?? [];
    // Return newest first, capped at OBSERVATION_CAP
    return list.slice(-OBSERVATION_CAP).reverse();
}
export function clearObservations(turnId) {
    byTurn.delete(turnId);
}
