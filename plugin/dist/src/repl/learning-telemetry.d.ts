export declare const TELEMETRY_ROTATE_BYTES: number;
export interface CapsFingerprint {
    packs: string[];
    libs: string[];
    verbs: string[];
}
export interface TelemetryRecord {
    ts: string;
    session: string;
    /** RF-SESSION-ID provenance; absent on records written before the fix. */
    session_source?: SessionSource;
    turn_index: number;
    code_hash: string;
    status: string;
    duration_ms: number;
    script_bytes: number;
    output_bytes?: number;
    envelope_bytes?: number;
    index_rendered?: boolean;
    caps?: CapsFingerprint;
    classes?: string[];
}
export declare function telemetryPath(projectRoot: string): string;
/** Stable, non-reversible script identity (dedup + structure, never the text itself). */
export declare function codeHash(script: string): string;
/**
 * RF-SESSION-ID — resolve the host session identity for a turn.
 *
 * pi's tool-execute context does NOT carry `sessionId`; it carries `sessionManager` (a
 * ReadonlySessionManager whose Pick includes `getSessionId`). Reading the phantom field made the
 * `proc-<pid>` fallback win on EVERY turn, and because the polyrepl kernel is persistent that
 * value changes only when the pi host restarts — silently turning the learner's `sessions` gate
 * into a restart counter. This resolver reads the real path, keeps the process-scoped fallback for
 * the degraded case, and makes that degradation machine-readable: a silent fallback is exactly
 * what hid the defect for 154 turns.
 */
export type SessionSource = "host" | "fallback";
/** Why the process-scoped fallback was used. Empty string means "the host answered". */
export type SessionDegradeReason = "" | "no-context" | "no-session-manager" | "no-getter" | "getter-threw" | "empty" | "not-a-string";
/** The slice of pi's ExtensionContext this module needs (structurally typed on purpose). */
export interface HostSessionContext {
    sessionManager?: {
        getSessionId?: () => unknown;
    } | null;
}
export interface SessionIdResolution {
    /** Identity to record for this turn. */
    session: string;
    source: SessionSource;
    /** Non-empty exactly when `source === "fallback"`. */
    reason: SessionDegradeReason;
}
/** Pure: no I/O, no clock, no globals beyond the injected `pid`. Never throws. */
export declare function resolveSessionId(ctx: HostSessionContext | null | undefined, pid?: number): SessionIdResolution;
export declare function buildTelemetryRecord(input: {
    script: string;
    session: string;
    /** RF-SESSION-ID: "host" when pi supplied the real session, "fallback" when it degraded. */
    sessionSource?: SessionSource;
    turnIndex: number;
    status: string;
    durationMs: number;
    outputBytes?: number;
    envelopeBytes?: number;
    indexRendered?: boolean;
    now?: Date;
}): TelemetryRecord;
/** Appends one JSON line; rotates by rename past the size ceiling. Never throws (RNF-522/570). */
export declare function appendTelemetry(projectRoot: string, record: TelemetryRecord, opts?: {
    rotateBytes?: number;
}): boolean;
/**
 * RF-LEARN-COOLDOWN-01: `auto_min_interval_s` — the cooldown the Python config documents
 * ("cooldown for the detached background run") and that nothing used to read. Default 300 s.
 */
export declare const DEFAULT_CONSOLIDATE_INTERVAL_S = 300;
/**
 * RF-LEARN-COOLDOWN-01: interval from `.agent/learning/config.json`, in seconds.
 * `<= 0` disables the throttle; absent/invalid/unreadable falls back to the documented default
 * (never a silent permanent block, never an accidental spawn storm).
 */
export declare function readConsolidationIntervalSeconds(projectRoot: string): number;
/**
 * RF-LEARN-COOLDOWN-01: epoch ms of the last consolidation run, read from the card the Python side
 * already writes on every run (`status.json` → `ts`). `null` means "never ran" or unreadable.
 */
export declare function readLastConsolidationMs(projectRoot: string): number | null;
export interface ConsolidationTriggerOptions {
    projectRoot: string;
    extensionRoot: string;
    pythonBin?: string;
    /** DI seams (tests): clock, readers and the detached spawner. */
    now?: () => number;
    intervalSeconds?: (projectRoot: string) => number;
    lastRunMs?: (projectRoot: string) => number | null;
    spawner?: (command: string, argv: string[], options: {
        cwd: string;
        detached: boolean;
        stdio: "ignore";
        env: NodeJS.ProcessEnv;
    }) => {
        unref?: () => void;
    };
}
/** Test isolation: kill every detached consolidation child. */
export declare function stopConsolidationsForTests(): void;
export declare function triggerConsolidation(options: ConsolidationTriggerOptions): boolean;
/**
 * RF-631/RF-632: the ONLY entry point the tool uses to record a turn. When the learner is off it
 * returns false without touching the filesystem — no JSONL is created, no byte is written — and it
 * answers from the state file on every call, so a toggle applies to the very next invocation.
 */
export declare function appendTelemetryIfLearning(projectRoot: string, record: TelemetryRecord, opts?: {
    rotateBytes?: number;
}): boolean;
/**
 * RF-631: gate for the detached consolidation. While the learner is off NOTHING is spawned — the
 * pipeline must not even wake up; while on, the call reaches the spawner exactly as before.
 */
export declare function triggerConsolidationIfLearning(options: {
    projectRoot: string;
    extensionRoot: string;
    pythonBin?: string;
    now?: () => number;
    intervalSeconds?: (projectRoot: string) => number;
    lastRunMs?: (projectRoot: string) => number | null;
    spawner?: ConsolidationTriggerOptions["spawner"];
}): boolean;
/**
 * RF-685: ask the Python side to persist "this behavior was already proposed" (S3). Detached, argv
 * array, stdio ignored, never awaited — the same discipline as the consolidation trigger. Returns
 * false when the runtime is unavailable so the caller can surface the degradation instead of hanging.
 */
export declare function triggerSurfaceMark(options: {
    projectRoot: string;
    extensionRoot: string;
    signature: string;
    pythonBin?: string;
}): boolean;
