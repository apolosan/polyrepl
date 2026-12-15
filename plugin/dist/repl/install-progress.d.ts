export interface InstallEvent {
    event: string;
    total?: number;
    missing?: number;
    pip?: string;
    status?: string;
    done?: number;
    action?: string;
    installed?: string[];
    failed?: string[];
    [key: string]: unknown;
}
export interface ProgressState {
    phase: "idle" | "resolving" | "installing" | "done";
    total: number;
    done: number;
    failed: number;
    deferred: number;
    current?: string;
    action?: string;
    startedAt: number;
    lastEventAt: number;
    counted: Set<string>;
}
export declare function createProgress(startedAt: number): ProgressState;
/** Tolerant NDJSON reader: a foreign or truncated line is ignored, never fatal. */
export declare function parseEventLine(line: string | undefined): InstallEvent | undefined;
export declare function spinnerFrame(now: number): string;
/** Pure reducer: idempotent per package and monotone by construction. */
export declare function applyEvent(state: ProgressState, event: InstallEvent, now: number): ProgressState;
/** Seconds left, from the observed rate; undefined until the first real sample. */
export declare function etaSeconds(state: ProgressState, now: number): number | undefined;
/** One styled footer line: bar · percentage · counter · package · elapsed · ETA (+ failures). */
export declare function formatStatusBar(state: ProgressState, now: number, width?: number): string;
/** ASCII fallback for surfaces without Unicode/ANSI (RPC, print mode, logs). */
export declare function formatPlainLine(state: ProgressState, now: number): string;
/** Redraw throttle: the footer is refreshed at most every MIN_REDRAW_MS. */
export declare function shouldRedraw(lastDrawAt: number | undefined, now: number, minMs?: number): boolean;
