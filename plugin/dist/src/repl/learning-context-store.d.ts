/** Persist the new general for the NEXT turn's pre-script situation (atomic). */
export declare function writeLastGeneral(projectRoot: string, general: string, turn: number): void;
/** Read the persisted general of turn N-1; null when absent or corrupt. */
export declare function readLastGeneral(projectRoot: string): {
    general: string;
    turn: number;
} | null;
