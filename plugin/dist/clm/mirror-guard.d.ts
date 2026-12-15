export declare function _resetForTests(): void;
export declare function beginTurnGuard(turnId: string): void;
export declare function endTurnGuard(turnId: string): void;
/** RF-CLM-036: returns true if the tool call is allowed. */
export declare function canEditMirror(turnId: string, toolName: string): boolean;
