export interface WindowSample {
    turn: number;
    /** REAL usage reported by the host (undefined => the heuristic). */
    usageTokens?: number;
    /** Tamanho do working set do REPL (chars). */
    workingSetChars?: number;
    /** Limite de janela do modelo ativo, quando conhecido. */
    limitTokens?: number;
}
export type WindowLevel = "OK" | "INFO" | "SOFT" | "HARD";
export interface WindowVerdict {
    level: WindowLevel;
    tokensEst: number;
    source: "real" | "heuristic";
    /** Δtokens/Δturn over the last k=3 samples (0 when insufficient). */
    slopePerTurn: number;
    /** Projected turns until the limit; null when undetermined. */
    etaTurns: number | null;
}
export declare function computeWindowLevel(sample: WindowSample, history: WindowSample[]): WindowVerdict;
