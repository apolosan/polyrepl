import type { LearnerPipelineInput } from "../../src/repl/learner-pipeline.js";
export declare const SPECIFIC = "The agent printed a greeting to the output.";
export declare const MERGE = "Earlier turns prepared the workspace. The agent printed a greeting.";
export declare const SITUATION_TEXT = "The working copy is clean and the previous turn succeeded.";
export declare const REFLECTION_SCORED: string;
/** Manual clock — the agent decides when time passes. */
export declare function makeClock(start?: number): {
    clock: {
        t: number;
    };
    now: () => number;
    advance: (ms: number) => void;
};
/** Fake timers — a deadline only fires when the test fires it. */
export declare function makeTimers(): {
    pending: Array<{
        fn: () => void;
        ms: number;
        cleared: boolean;
    }>;
    setTimeoutFn: (fn: () => void, ms: number) => unknown;
    clearTimeoutFn: (handle: unknown) => void;
    fireMs: (ms: number) => void;
};
type Canned = string | Error | (() => string);
export declare function kindOf(prompt: string): string;
/**
 * Controllable fake sub-LLM. A canned value resolves at once; "pend" (the default for an
 * unknown kind) stays pending until the test releases it — the harness for concurrency
 * assertions ("the situation starts while the reflection is still running").
 */
export declare function makeFakeQuery(clock: {
    t: number;
}): {
    query: (prompt: string) => Promise<string>;
    starts: string[];
    ends: string[];
    canned: Map<string, Canned | "pend">;
    kinds: () => string[];
    release: (kind: string, v: string) => void;
};
export declare function makeWrites(): {
    calls: unknown[];
    fn: (s: unknown) => Promise<void>;
};
export declare function tmpRoot(prefix: string): string;
export declare function baseInput(tmp: string, clock: {
    t: number;
}, timers: ReturnType<typeof makeTimers>, overrides?: Partial<LearnerPipelineInput>): LearnerPipelineInput;
/** Drain microtasks without touching any timer (all deadline timers are fake). */
export declare function flush(rounds?: number): Promise<void>;
export {};
