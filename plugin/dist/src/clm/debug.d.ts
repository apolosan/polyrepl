export declare const MAX_DEBUG_LOG_BYTES: number;
export declare function rotateDebugLogAt(logPath: string): void;
export declare function rotateDebugLog(logPath: string): Promise<void>;
export declare function rotateDebugLogSync(logPath: string): void;
/** The canonical CLM debug log lives at <projectRoot>/.agent/clm/debug.log. */
export declare function defaultDebugLogPath(projectRoot: string): string;
export { dirname } from "node:path";
