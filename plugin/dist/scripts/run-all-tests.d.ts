export type UnitKind = "ts" | "py";
export type UnitStatus = "ok" | "failed" | "timeout" | "skipped";
export interface Unit {
    id: string;
    kind: UnitKind;
    relPath: string;
}
export interface UnitResult {
    id: string;
    kind: UnitKind;
    status: UnitStatus;
    durationMs: number;
    files?: number;
    tests?: number;
    skipped?: number;
    failed?: number;
}
/** Every test unit under `tests/unit`, sorted and deterministic. */
export declare function enumerateUnits(root: string): Unit[];
/** Read the vitest summary lines. Missing information is reported as 0, never as a crash. */
export declare function parseVitestSummary(text: string): {
    files: number;
    tests: number;
    skipped: number;
    failed: number;
};
/** Read the unittest summary. `ok` is only true when the run actually printed `OK`. */
export declare function parseUnittestSummary(text: string): {
    tests: number;
    failures: number;
    errors: number;
    ok: boolean;
    durationMs: number;
};
/** One short ASCII progress line — the heartbeat that keeps a driven run observable. */
export declare function formatHeartbeat(input: {
    index: number;
    total: number;
    id: string;
    elapsedMs: number;
    budgetMs: number;
}): string;
export interface BudgetInput {
    results: UnitResult[];
    budgetMs: number;
    slowest?: number;
}
export interface BudgetReport {
    totalMs: number;
    overBudget: boolean;
    verdict: "pass" | "fail";
    failedIds: string[];
    slowest: UnitResult[];
}
export declare function budgetReport(input: BudgetInput): BudgetReport;
export interface SummaryInput {
    results: UnitResult[];
    budgetMs: number;
    startedAt: string;
    finishedAt: string;
    slowest?: number;
}
/** Machine-readable summary: the audit trail of a validation run. */
export declare function summarize(input: SummaryInput): Record<string, unknown>;
interface Options {
    budgetMs: number;
    only?: UnitKind;
    max?: number;
    unit?: string;
    heartbeatMs: number;
    summaryPath: string;
    unitTimeoutMs: number;
}
export declare function parseArgs(argv: string[]): Options;
export declare function main(argv?: string[]): Promise<number>;
export {};
