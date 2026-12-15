import { type Curation, type CuratorQuery, type MemoryAnswer } from "./memory-curator.js";
export declare function sharedStatePath(projectRoot: string): string;
/** RF-MEM-10: a goal INSTANCE (text + creation time) inside one agent session; no goal is its own scope. */
export declare function memoryScope(session: string, goal: {
    text: string;
    createdAt: string;
} | null | undefined): string;
export declare function resetRecallLedgerForTests(): void;
/** Never throws: a failed read/write degrades with a notice. */
export declare function applyMemoryTurn(projectRoot: string, turn: {
    goal: string;
    script: string;
    output: string;
}, query?: CuratorQuery, scope?: string): Promise<Curation>;
/** RF-MEM-11: answer an explicit memory question against the shared map (read-only). Never throws. */
export declare function answerMemoryTurn(projectRoot: string, question: string, query?: CuratorQuery): Promise<MemoryAnswer>;
