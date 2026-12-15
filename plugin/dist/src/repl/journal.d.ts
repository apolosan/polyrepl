export interface JournalEvent {
    /** Canonical turn event; the log also carries learner/MCP/telemetry events. */
    event: string;
    status: "ok" | "err" | "timeout";
    durationMs: number;
    scriptBytes: number;
    outputBytes: number;
    /** RF-520: capability fingerprint of the executed script (never its text — RNF-522). */
    caps?: {
        packs: string[];
        libs: string[];
        verbs: string[];
    };
    /** RF-501: whether the capability surface was rendered on this turn. */
    indexRendered?: boolean;
    /** RNF-520: measured envelope size, so budget deltas are auditable. */
    envelopeBytes?: number;
    ts: string;
    [key: string]: unknown;
}
export declare function appendEvent(logPath: string, entry: Omit<JournalEvent, "ts">): void;
export declare function readEvents(logPath: string): JournalEvent[];
/** Shared journal location, relative to the project root. */
export declare const JOURNAL_REL_PATH = ".agent/events.log";
export type LearningEventName = "proactive_surfaced" | "bundle_sync" | "veto" | "libs_probe" | "libs_ensure";
export interface LearningJournalRecord {
    event: LearningEventName;
    outcome?: string;
    sig?: string;
    source?: "ts" | "py";
    imported?: number;
    exported?: number;
    skipped?: number;
    rejected?: number;
}
export declare function journalPathFor(projectRoot: string): string;
/**
 * Append ONE learning event. Returns false (never throws) when the record is invalid or the journal is
 * unwritable: observability must not break the action it observes.
 */
export declare function appendLearningEvent(projectRoot: string, record: LearningJournalRecord): boolean;
