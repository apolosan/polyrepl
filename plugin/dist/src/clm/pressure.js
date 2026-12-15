/** RF-CLM-028: usage% -> pressure state. Thresholds: <50 low, [50,75) medium, [75,90) high, >=90 critical. */
export function getPressure(usagePercent) {
    const u = Math.max(0, Math.min(100, usagePercent));
    if (u < 50)
        return "low";
    if (u < 75)
        return "medium";
    if (u < 90)
        return "high";
    return "critical";
}
/** RF-CLM-028: state machine; never demotes (high stays high until reset). */
export function nextState(current, usagePercent) {
    const next = getPressure(usagePercent);
    // Rank order for non-demotion
    const rank = { low: 0, medium: 1, high: 2, critical: 3 };
    return rank[next] >= rank[current] ? next : current;
}
/** RF-CLM-028: pressure-based compact trigger: high or critical. */
export function shouldCompactOnPressure(state) {
    return state === "high" || state === "critical";
}
