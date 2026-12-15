import { Type, type TSchema } from "typebox";
import type { AgentToolResult, Theme, ToolRenderResultOptions } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import { type EnvelopeInput } from "../repl/envelope.js";
import { parseJsContextReadOutput } from "../repl/context.js";
import { runLearnerPipeline, type PreScriptNarrative } from "../repl/learner-pipeline.js";
import { type TruncationShape } from "./format.js";
import type { SessionPort } from "../repl/session-port.js";
/** Turn parameters every backend tool exposes (RF-1103 payload seam included). */
export interface BackendTurnParams {
    code: string;
    timeout_ms?: number;
    preNarrative?: PreScriptNarrative;
    /** Backend-specific parameters declared through `extraParams` (e.g. the shell's unsafe_confirm). */
    [extra: string]: unknown;
}
/** One turn's outcome. `meta` is an opaque channel from `runScript` to the later hooks. */
export interface TurnResult {
    ok: boolean;
    value: string;
    error?: string;
    /** The script's returned values, forwarded to the learner on success (Lua/Python/JS). */
    returns?: string[];
    meta?: Record<string, unknown>;
}
/** The pi tool-call context this pipeline reads (cwd, session id). */
export interface BackendTurnContext {
    cwd?: string;
    sessionManager?: {
        getSessionId?: () => unknown;
    };
}
/**
 * Everything a backend must supply. Deliberately FACTS, not behaviour: if an
 * adapter starts deciding how a turn is assembled, the pipeline is no longer
 * single.
 */
export interface BackendTurnAdapter {
    /** Seam language identity — drives the learner, the fences and the preview header. */
    language: "lua" | "python" | "js" | "julia" | "lisp" | "shell";
    /** Tool identity registered with pi. */
    toolName: string;
    toolLabel: string;
    description: string;
    promptSnippet: string;
    promptGuidelines: string[];
    /** `details.version` — the language version hint shown to the host. */
    versionHint: string;
    /** Human name used in the session-error sentence ("Julia session error: ..."). */
    providerName: string;
    /** Install hint appended to the session-error sentence. */
    installHint: string;
    /** renderCall prefix ("julia script"). */
    renderCallLabel: string;
    /** [ENV] payload for this language. */
    env(): EnvelopeInput["env"];
    /** Resolve (and lazily spawn) the session for one project root. */
    openSession(projectRoot: string): Promise<SessionPort>;
    /** Snippet reading the CLM/context slot from the live session. */
    contextReadSnippet(): string;
    /** Snippet writing the context slot back into the live session. */
    contextWriteSnippet(state: unknown): string;
    /** One-shot [HELPERS] catalog text, rendered from the language's helper source. */
    helpersCatalog(): string;
    /**
     * RF-SEAM-08: the per-language facts the immutably-scanned source contract
     * (tests/unit/repl-conformance, turn-timeout-uniform, model-text-cap,
     * mcp-channel-wiring, mcp-narrative-tools, narrative-conformance) requires to
     * live in the backend file: the guard+broker order, the timeout clamp and its
     * documented default, the pre-abort guard, the journal shape, the 13-section
     * envelope, the capped infrastructure-failure result and the learner call.
     * Injected instead of inlined, so the sequence stays single while each backend
     * still owns its own literals.
     */
    prepare(projectRoot: string): Promise<void>;
    resolveTimeout(raw: number | undefined, params: {
        timeout_ms?: number;
    }): number;
    timeoutHint: string;
    abortGuard(signal?: AbortSignal): void;
    toolTurn(payload: {
        tool: {
            isError: boolean;
            outputText: string;
        };
    }, ctx?: {
        session: SessionPort;
        projectRoot: string;
        params: BackendTurnParams;
    }): TurnResult | Promise<TurnResult>;
    journalSessionError(projectRoot: string, error: unknown): void;
    envelope(sections: Omit<EnvelopeInput, "env"> & {
        env: EnvelopeInput["env"];
    }, ctx: {
        projectRoot: string;
    }): string;
    infraFailure(projectRoot: string, input: string, error: unknown, agentVersion: number): AgentToolResult<Record<string, unknown>>;
    runLearner: typeof runLearnerPipeline;
    /** Runs right after the session opens (shared-state refresh). A throw is journaled, never fatal. */
    beforeTurn?(session: SessionPort, ctx: {
        projectRoot: string;
    }): Promise<void>;
    /** Replaces the plain `session.execute` for a SCRIPT turn (host-call lane). Tool-call turns bypass it. */
    runScript?(session: SessionPort, ctx: ScriptTurnContext): Promise<TurnResult>;
    /** Persist AGENT_STATE after the learner step; supplies keys, dump and AGENT_VERSION instead of the snapshot file. */
    snapshotTurn?(session: SessionPort, ctx: {
        timeoutMs: number;
        projectRoot: string;
        result: TurnResult;
    }): Promise<TurnSnapshot>;
    /** Run `snapshotTurn` BEFORE the learner step so the learner sees this turn's real keys and dump outcome (shell). */
    snapshotBeforeLearner?: boolean;
    /** [ENV] from the live session and the turn result (runtime version, interpreter path, discovery). */
    envFor?(session: SessionPort, result?: TurnResult): EnvelopeInput["env"];
    /** Applies the 50KB / 2000-line gate to the envelope; defaults to `truncateHead` with the shared caps. */
    truncateEnvelope?(envelope: string): TruncationShape;
    /** The `code` parameter description in the tool schema; defaults to "<providerName> source code to execute". */
    codeDescription?: string;
    /** Extra tool parameters merged into the schema next to `code` and `timeout_ms`. */
    extraParams?: Record<string, TSchema>;
    /** Runs after the learner record and before a failed script is rejected. A throw is journaled, never fatal. */
    afterEnvelope?(ctx: {
        envelope: string;
        projectRoot: string;
        result: TurnResult;
        durationMs: number;
        stateKeys: string[];
    }): Promise<void>;
    /** The model-facing `content[0].text`; defaults to the success framing around the (possibly truncated) envelope. */
    toolText?(ctx: ToolTextContext): string;
    /** One-shot [HELPERS] text from the live session. A throw omits the section. */
    helpersFor?(session: SessionPort): Promise<string | undefined>;
    /** The [OUTPUT] body; defaults to the learner's `turnOutput`. */
    outputFor?(result: TurnResult, learner: {
        turnOutput: string;
    }, session: SessionPort): string;
    /** Builds the TUI Markdown component for a rendered envelope; defaults to padding (1, 1) with the host theme. */
    renderMarkdown?(text: string): Component;
    /** Decodes the context read-back; defaults to the JSON form (Lua and Python use a base64 two-line form). */
    parseContextRead?(output: string): ReturnType<typeof parseJsContextReadOutput>;
    /** Extra / overriding arguments for the learner pipeline (Python's interpreter, Lua's `prevStateKeys: []`). */
    learnerArgs?(session: SessionPort, ctx: {
        prevStateKeys: string[] | undefined;
    }): Record<string, unknown>;
    /**
     * Like `helpersFor` but called on EVERY turn with the gate state, for a backend whose [HELPERS] section can
     * render without the one-shot gate (Python's capability index). The pipeline consumes the gate for script
     * turns only and reports the outcome in `gateOpen`. Takes precedence over `helpersFor`. A throw omits [HELPERS].
     */
    helpersAlways?(session: SessionPort, ctx: {
        gateOpen: boolean;
        payloadKind: "script" | "tool";
    }): Promise<string | undefined>;
    /** Extra facts for the shared turn recorder: telemetry `index_rendered` and journal `turn` fields. A throw is ignored. */
    recordExtras?(session: SessionPort, result: TurnResult, ctx?: BackendTurnContext): {
        indexRendered?: boolean;
        turnEvent?: Record<string, unknown>;
    };
    /** Reject a FAILED script (Lua/Python contract). The adapter owns the literal, so the capped throw stays in its file. */
    rejectFailure?(envelope: string, projectRoot: string): never;
    /** The `details` object the host and the renderer read. */
    buildDetails?(ctx: TurnDetailsContext): Record<string, unknown>;
    /** Always runs once, with the session or undefined when it never opened. A throw is swallowed. */
    release?(session: SessionPort | undefined): Promise<void>;
}
/** What `runScript` needs to enforce ONE aggregate host-call budget per turn (D36). */
export interface ScriptTurnContext {
    code: string;
    timeoutMs: number;
    signal?: AbortSignal;
    turnEntryMs: number;
    projectRoot: string;
    ctx?: BackendTurnContext;
    /** The raw tool-call parameters, including every `extraParams` field. */
    params: BackendTurnParams;
}
export interface ToolTextContext {
    baseOutput: string;
    truncation: TruncationShape;
    fullPath?: string;
    payloadKind: "script" | "tool";
    result: TurnResult;
}
/** The keys, dump section and live AGENT_VERSION a backend reports after persisting its state. */
export interface TurnSnapshot {
    stateKeys: string[];
    dump: NonNullable<EnvelopeInput["dump"]>;
    agentVersion: number;
    /** Store `stateKeys` as the next turn's previous keys even when the dump failed (shell). Default: only when the dump is ok. */
    remember?: boolean;
}
export interface TurnDetailsContext {
    ok: boolean;
    envelope: string;
    stateKeys: string[];
    durationMs: number;
    truncated: boolean;
    fullPath?: string;
    result: TurnResult;
}
/** Tests: clear the per-language bookkeeping (previous keys, AGENT_VERSION) between temp roots. */
export declare function resetTurnPipelineForTests(): void;
/** The exact string `renderCall` shows (exported so the formatting rule is testable). */
export declare function formatRenderCall(label: string, args: {
    code?: string;
} | undefined): string;
/** The collapsed preview body for an envelope (exported for the same reason). */
export declare function formatCollapsedPreview(adapter: BackendTurnAdapter, envelope: string): string;
/**
 * Run ONE turn. The order below is the contract; the adapter cannot reorder it.
 */
export declare function runBackendTurn(adapter: BackendTurnAdapter, params: BackendTurnParams, signal?: AbortSignal, ctx?: BackendTurnContext): Promise<AgentToolResult<Record<string, unknown>>>;
/**
 * Build the registered tool definition from an adapter. Every backend tool is
 * this call plus a data literal, so `name`/`label`/`parameters`/renderers can
 * never drift from the pipeline again.
 */
export declare function backendTurnTool(adapter: BackendTurnAdapter): {
    name: string;
    label: string;
    description: string;
    promptSnippet: string;
    promptGuidelines: string[];
    parameters: Type.TObject<{
        code: Type.TString;
        timeout_ms: Type.TOptional<Type.TInteger>;
    }>;
    execute(_toolCallId: string, params: BackendTurnParams, signal?: AbortSignal, _onUpdate?: unknown, ctx?: BackendTurnContext): Promise<AgentToolResult<Record<string, unknown>>>;
    renderCall(args: {
        code?: string;
    }, _theme: Theme): Component;
    renderResult(result: AgentToolResult<Record<string, unknown>>, options: ToolRenderResultOptions | undefined, _theme: Theme): Component;
};
