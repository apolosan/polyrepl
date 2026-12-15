export type PressureState = "low" | "medium" | "high" | "critical";
/** RF-CLM-028: usage% -> pressure state. Thresholds: <50 low, [50,75) medium, [75,90) high, >=90 critical. */
export declare function getPressure(usagePercent: number): PressureState;
/** RF-CLM-028: state machine; never demotes (high stays high until reset). */
export declare function nextState(current: PressureState, usagePercent: number): PressureState;
/** RF-CLM-028: pressure-based compact trigger: high or critical. */
export declare function shouldCompactOnPressure(state: PressureState): boolean;
