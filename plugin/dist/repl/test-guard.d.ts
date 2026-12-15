/** Known test runner patterns - each is a RegExp that matches a CALL, not a bare word. */
export declare const TEST_EXECUTOR_PATTERNS: RegExp[];
/**
 * RF-3286..RF-3290: returns true iff the code contains a raw test executor call
 * NOT wrapped in helpers.test.run.
 */
export declare function isTestExecutorCall(code: string): boolean;
/** RF-ASYNC-09: the matched raw test-runner invocation, or null (feeds the refusal message). */
export declare function findTestExecutorCall(code: string): string | null;
/**
 * Builds the teaching refusal message.
 */
export declare function buildRefusalMessage(detected: string): string;
