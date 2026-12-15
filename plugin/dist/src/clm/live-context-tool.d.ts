import type { ContextDocumentSnapshot } from './types.js';
import type { ClmSessionContext } from './session-id.js';
export declare function _resetClmSessionForTests(sessionId: string): void;
export declare function _setClmSnapshotForTests(sessionId: string, snap: ContextDocumentSnapshot): void;
export interface LiveContextToolResult {
    content: Array<{
        type: 'text';
        text: string;
    }>;
    details?: Record<string, unknown>;
}
export declare const liveContextTool: {
    name: string;
    label: string;
    description: string;
    parameters: import("@sinclair/typebox").TUnion<[import("@sinclair/typebox").TObject<{
        op: import("@sinclair/typebox").TLiteral<"headers">;
    }>, import("@sinclair/typebox").TObject<{
        op: import("@sinclair/typebox").TLiteral<"read">;
        block_id: import("@sinclair/typebox").TString;
    }>, import("@sinclair/typebox").TObject<{
        op: import("@sinclair/typebox").TLiteral<"edit">;
        block_id: import("@sinclair/typebox").TString;
        body: import("@sinclair/typebox").TString;
    }>, import("@sinclair/typebox").TObject<{
        op: import("@sinclair/typebox").TLiteral<"add">;
        new_id: import("@sinclair/typebox").TString;
        role: import("@sinclair/typebox").TString;
        body: import("@sinclair/typebox").TString;
    }>, import("@sinclair/typebox").TObject<{
        op: import("@sinclair/typebox").TLiteral<"remove">;
        block_id: import("@sinclair/typebox").TString;
    }>]>;
    execute(_id: string, params: any, ctx?: ClmSessionContext): Promise<LiveContextToolResult>;
};
/** Drop the in-memory buffer AND snapshot for a session. Used by the tool on
 *  /reload, by tests, and by session_shutdown. */
export declare function resetClmSessionForTests(sessionId: string): void;
/** Get the current snapshot (or undefined) for the given session. */
export declare function getClmSnapshotForSession(sessionId: string): ContextDocumentSnapshot | undefined;
/** Set the current snapshot for the given session. Used by session_start to
 *  rehydrate from a persisted 'live-context-state' session entry. */
export declare function setClmSnapshotForSession(sessionId: string, snap: ContextDocumentSnapshot): void;
/** Get the current edit buffer (creating an empty one if needed) for the
 *  session — used by the turn_end hook to drain pending edits. */
/** Count of buffered edit ops waiting to be flushed by the next turn_end. */
export declare function getClmBufferSize(sessionId: string): number;
/** Canonical sessionId resolver — same rule as the tool. */
export declare function clmSessionId(ctx?: ClmSessionContext, explicitSessionId?: unknown): string;
/** Apply a sequence of buffered edit ops to the current snapshot and write
 *  the result to `mirrorStore` (if provided). Returns the new snapshot and
 *  the ApplyResult. If the session has no snapshot, returns undefined. */
export declare function flushClmEdits(sessionId: string, mirrorStore?: {
    write: (text: string) => Promise<void>;
}): Promise<{
    snapshot: ContextDocumentSnapshot;
    applied: number;
    reason?: string;
} | undefined>;
