/** RF-NMCP-020: hard allowance per polyrepl execution. */
export declare const MCP_CALLS_PER_TURN = 1;
/** Env-var prefix for per-family allowances (F-SUBSYS-P3-01 safe part). */
export declare const TURN_FAMILY_ALLOWANCE_ENV_PREFIX = "POLYREPL_TURN_ALLOWANCE_";
/** Orphan markers (crashed hosts) are swept after this TTL. */
export declare const TURN_MARKER_TTL_MS: number;
/** Env vars carried to the out-of-process CLI shim. */
export declare const TURN_ENV_ID = "POLYREPL_MCP_TURN_ID";
export declare const TURN_ENV_DIR = "POLYREPL_MCP_TURN_DIR";
export interface McpTurnBudget {
    readonly id: string;
    readonly dir: string;
}
export type McpTurnConsume = {
    ok: true;
} | {
    ok: false;
    reason: "exhausted" | "unavailable";
    message: string;
};
export declare function turnFamilyAllowance(family: string): number;
/** `<projectRoot>/.agent/mcp/turns` — shared by every process of the project. */
export declare function turnDirFor(projectRoot: string): string;
export declare function turnMarkerPath(turn: McpTurnBudget): string;
/**
 * Open the budget for one polyrepl invocation. Re-entrant: a nested begin
 * (polyrepl -> delegate, or a nested tool call) returns the SAME budget and
 * never refills the allowance. Only the outermost `endMcpTurn` closes it.
 */
export declare function beginMcpTurn(opts: {
    projectRoot: string;
    id?: string;
}): McpTurnBudget;
export declare function currentMcpTurn(): McpTurnBudget | null;
/**
 * Close the budget. Identity-checked: a late `end` from a turn that was
 * already replaced can never clear the live turn's marker.
 */
export declare function endMcpTurn(turn: McpTurnBudget): void;
/** Test isolation: forget the active turn and the prune throttle. */
export declare function resetMcpTurnForTests(): void;
/**
 * Consume the single slot of the current turn. Returns `{ok:true}` when no
 * polyrepl turn is active (legacy behavior for direct manager consumers).
 * Fails CLOSED when the ledger cannot be written: a policy limit that silently
 * degrades to unlimited is worse than a refused call.
 */
export declare function consumeTurnCall(family?: string, explicitTurn?: McpTurnBudget | null): McpTurnConsume;
export declare function consumeMcpTurnCall(explicitTurn?: McpTurnBudget | null): McpTurnConsume;
/**
 * RF-NMCP-028: give the slot back after a dispatch that never sent `tools/call`.
 * Removes only THIS turn's marker; idempotent (a second refund finds no marker and
 * returns false), so a refund can never raise the allowance above one.
 */
export declare function refundMcpTurnCall(explicitTurn?: McpTurnBudget | null): boolean;
