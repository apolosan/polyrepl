/** RF-79 discovery shape narrowed to what the learner CLI needs. */
export interface LearnerPythonDiscovery {
    bin: string;
    version: string;
    args: string[];
}
/** RF-2015: interpreter + argv prefix, exactly the pair `resolveLearnerCommand` consumes. */
export interface LearnerPythonCommand {
    command: string;
    argvPrefix: string[];
}
export interface LearnerPythonOptions {
    /** DI seam (mirrors `LearnerExecute` and the `spawner` seam in session-hooks). */
    discover?: () => Promise<LearnerPythonDiscovery>;
    /** RNF-2011: failure sink — the caller journals it. Never throws. */
    onDegrade?: (reason: string) => void;
}
/** RF-2015: test isolation — drop every memoized resolution. */
export declare function resetLearnerPythonCacheForTests(): void;
/**
 * RF-JSL-05: a JS interpreter can never run `-m learning.recommend`.
 * Flags bare `node`, `nodejs`, absolute paths to either, and versioned/suffixed
 * names (`node24`, `node-24`) — the shapes a PATH or provider override may yield.
 */
export declare function isJsInterpreterBinary(bin: string): boolean;
/**
 * RF-2015: resolve the learner interpreter for the JS surface.
 *
 * Returns `{ command, argvPrefix }` or `undefined`. RNF-2011: never throws — a
 * discovery failure is reported through `onDegrade` and degrades to the
 * documented fallback so a turn is never broken by learning infrastructure.
 */
export declare function resolveLearnerPython(projectRoot: string, opts?: LearnerPythonOptions, signal?: AbortSignal): Promise<LearnerPythonCommand | undefined>;
/**
 * RF-2006 / RF-2007: the `LearnerCliOptions` fragment for this project root.
 * An unresolved Python yields `{}`, which keeps the invoker's own fallback.
 */
export declare function learnerCliOptionsFor(projectRoot: string, opts?: LearnerPythonOptions, signal?: AbortSignal): Promise<{
    pythonBin?: string;
    argvPrefix?: string[];
}>;
