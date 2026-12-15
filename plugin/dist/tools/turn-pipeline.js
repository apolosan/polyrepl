// src/tools/turn-pipeline.ts
//
// RF-SEAM-04 (PLAN_ASYNC_MODE §5, §6 item 3): the ONE turn pipeline.
//
// The six backend tools each carried a copy of the turn sequence (323 identical
// lines between luarepl.ts and pyrepl.ts; 294 between juliaRepl.ts and
// sbclRepl.ts). Every envelope change had to be made six times, and the copies
// had already drifted (Julia/SBCL grew a [HELPERS] gate, the Lua family kept a
// private one). This module owns the sequence; a backend supplies language FACTS
// only.
//
// Design (design-patterns MCP consultation 2026-11-20; weak candidates —
// Exclusive Choice 47.1%, Abstract Server 45.8% — so the recorded decision rests
// on PLAN_ASYNC_MODE §6, which already names the pattern):
//   * Template Method — `runBackendTurn` fixes the invariant order; the adapter
//     fills the holes. Subclassing was rejected: the languages are not a type
//     hierarchy, they are configurations.
//   * Chain of Responsibility — the model-facing gate stays one chain:
//     capture -> clamp -> truncate (`capModelText`), so success, failure and
//     infrastructure failure cannot diverge.
//   * Facade — the job lane (phase 2) drives a turn through the same function
//     with a different SessionPort; it never learns a language name.
import * as fs from "node:fs";
import * as path from "node:path";
import { Type } from "typebox";
import { piTui } from "./pi-host.js";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, truncateHead } from "../repl/truncate.js";
import { buildCollapsedPreview } from "../repl/envelope.js";
import { readTurnPayload } from "../repl/turn-payload.js";
import { consumeHelpersSection } from "../repl/helpers-gate.js";
import { parseJsContextReadOutput } from "../repl/context.js";
import { appendEvent, journalPathFor } from "../repl/journal.js";
import { recordLearnerTurn, runLearnerPipeline, } from "../repl/learner-pipeline.js";
import { mcpSectionForTurn } from "../mcp/runtime.js";
import { markdownTheme } from "./pi-host.js";
import { buildToolText } from "./format.js";
/** Per-language bookkeeping: the copies kept these maps per MODULE. */
const lastStateKeys = new Map();
const agentVersions = new Map();
const bookkeepingKey = (adapter, projectRoot) => `${adapter.language}:${projectRoot}`;
function currentAgentVersion(adapter, root) {
    return agentVersions.get(bookkeepingKey(adapter, root)) ?? 1;
}
function bumpAgentVersion(adapter, root) {
    agentVersions.set(bookkeepingKey(adapter, root), currentAgentVersion(adapter, root) + 1);
}
/** RF-JR-68 / RF-LP-68: previous turn's AGENT_STATE keys per language + root. */
function readAgentStateKeys(snapshotPath) {
    if (!snapshotPath)
        return [];
    try {
        const parsed = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
        const data = parsed && typeof parsed === "object"
            ? parsed.data
            : undefined;
        return data && typeof data === "object" ? Object.keys(data) : [];
    }
    catch {
        return [];
    }
}
/** Snapshot file size + key count, best-effort. */
function readSnapshotMeta(snapshotPath) {
    if (!snapshotPath)
        return undefined;
    try {
        const stat = fs.statSync(snapshotPath);
        return { bytes: stat.size, keyCount: readAgentStateKeys(snapshotPath).length };
    }
    catch {
        return undefined;
    }
}
/** The canonical cross-REPL snapshot every protocol-owning bridge writes (RF-93). */
function snapshotPathFor(projectRoot) {
    return path.join(projectRoot, ".agent", "snapshots", "agent_state.json");
}
/** Tests: clear the per-language bookkeeping (previous keys, AGENT_VERSION) between temp roots. */
export function resetTurnPipelineForTests() {
    lastStateKeys.clear();
    agentVersions.clear();
}
/** The exact string `renderCall` shows (exported so the formatting rule is testable). */
export function formatRenderCall(label, args) {
    const code = typeof args?.code === "string" ? args.code : "";
    return `${label} (${Buffer.byteLength(code, "utf8")} bytes)\n`;
}
/** The collapsed preview body for an envelope (exported for the same reason). */
export function formatCollapsedPreview(adapter, envelope) {
    return buildCollapsedPreview(envelope, adapter.language);
}
/**
 * Run ONE turn. The order below is the contract; the adapter cannot reorder it.
 */
export async function runBackendTurn(adapter, params, signal, ctx) {
    adapter.abortGuard(signal);
    // D33/D36: turn-entry timestamp anchors the adaptive narrative budget.
    const turnEntryMs = Date.now();
    const projectRoot = ctx?.cwd ?? process.cwd();
    // RF-12 + RF-CONF-12/RF-NMCP-029: the guard, then the broker, before the spawn.
    await adapter.prepare(projectRoot);
    const timeoutMs = adapter.resolveTimeout(params.timeout_ms, params);
    // RF-1103: the turn payload — a script (default) or an executed tool call.
    const payload = readTurnPayload(params);
    const turnInput = payload.kind === "tool" ? payload.tool.inputText : params.code;
    // Assigned inside the guard; `release` receives undefined when the session never opened.
    let live;
    try {
        return await runOpenedTurn();
    }
    finally {
        try {
            await adapter.release?.(live);
        }
        catch {
            /* termination is best-effort; the turn outcome stands */
        }
    }
    async function runOpenedTurn() {
        const startedAt = Date.now();
        let r;
        try {
            // The spawn lives INSIDE the guard: resolving a session is where an
            // infrastructure failure actually happens (missing interpreter, broken
            // bridge), and it must render the language-correct envelope instead of
            // throwing past the tool boundary.
            live = await adapter.openSession(projectRoot);
            if (adapter.beforeTurn) {
                try {
                    await adapter.beforeTurn(live, { projectRoot });
                }
                catch (e) {
                    appendEvent(journalPathFor(projectRoot), {
                        event: "shared_state_refresh_failed",
                        error: e instanceof Error ? e.message : String(e),
                    });
                }
            }
            r = payload.kind === "tool"
                ? await adapter.toolTurn(payload, { session: live, projectRoot, params })
                : adapter.runScript
                    ? await adapter.runScript(live, { code: payload.code, timeoutMs, signal, turnEntryMs, projectRoot, ctx, params })
                    : await live.execute(payload.code, { timeoutMs, signal });
        }
        catch (e) {
            // An infrastructure failure must still render the CORRECT per-language
            // header (otherwise the renderer falls back to raw text and mislabels the
            // turn) and RF-CONF-07 requires the reason in the journal. The adapter owns
            // both literals; the recovery path is uniform.
            return adapter.infraFailure(projectRoot, turnInput, e, currentAgentVersion(adapter, projectRoot));
        }
        const session = live;
        const durationMs = Date.now() - startedAt;
        const snapshotPath = snapshotPathFor(projectRoot);
        const prevStateKeys = lastStateKeys.get(bookkeepingKey(adapter, projectRoot));
        // Without `snapshotTurn` the keys come from the canonical snapshot file; with it the learner sees the
        // PREVIOUS turn's keys because the dump runs after the learner step (legacy Lua/Python/JS order).
        let stateKeys = adapter.snapshotTurn ? (prevStateKeys ?? []) : readAgentStateKeys(snapshotPath);
        const dumpMeta = readSnapshotMeta(snapshotPath);
        // RF-UX-NODUMP: the dump payload is still computed and passed every turn
        // (accepted input across the six backends); buildEnvelope renders no [DUMP].
        if (!adapter.snapshotTurn && r.ok)
            bumpAgentVersion(adapter, projectRoot);
        let dumpSection = r.ok
            ? (dumpMeta && dumpMeta.bytes > 0
                ? { ok: true, path: snapshotPath, bytes: dumpMeta.bytes, keyCount: dumpMeta.keyCount }
                : { ok: false, reason: "snapshot not present" })
            : { ok: false, reason: r.error || "turn failed before snapshot" };
        let agentVersion = currentAgentVersion(adapter, projectRoot);
        let remember = false;
        const takeSnapshot = async () => {
            try {
                const snap = await adapter.snapshotTurn(session, { timeoutMs, projectRoot, result: r });
                stateKeys = snap.stateKeys;
                dumpSection = snap.dump;
                agentVersion = snap.agentVersion;
                remember = snap.remember === true;
            }
            catch (e) {
                stateKeys = [];
                dumpSection = { ok: false, reason: e instanceof Error ? e.message : String(e) };
            }
            if (dumpSection.ok || remember)
                lastStateKeys.set(bookkeepingKey(adapter, projectRoot), stateKeys);
        };
        if (adapter.snapshotTurn && adapter.snapshotBeforeLearner)
            await takeSnapshot();
        const pipeline = await adapter.runLearner({
            projectRoot,
            turnEntryMs,
            language: adapter.language,
            ...(params.preNarrative !== undefined ? { preNarrative: params.preNarrative } : {}),
            code: turnInput,
            actionKind: payload.kind === "tool" ? "tool" : undefined,
            ok: r.ok,
            ...(r.ok ? {} : { error: r.error ?? "unknown" }),
            durationMs,
            rawOutput: r.value,
            ...(r.ok && r.returns ? { returns: r.returns } : {}),
            stateKeys,
            ...(prevStateKeys ? { prevStateKeys } : {}),
            dumpOk: adapter.snapshotTurn && !adapter.snapshotBeforeLearner ? true : dumpSection?.ok === true,
            ...(adapter.learnerArgs ? adapter.learnerArgs(session, { prevStateKeys }) : {}),
            ctx: ctx ?? {},
            signal,
            readContext: async () => {
                try {
                    const read = await session.execute(adapter.contextReadSnippet(), { timeoutMs: 5_000, signal, plumbing: true });
                    return read.ok ? (adapter.parseContextRead ?? parseJsContextReadOutput)(read.value) : null;
                }
                catch {
                    return null;
                }
            },
            writeContext: async (state) => {
                await session.execute(adapter.contextWriteSnippet(state), { timeoutMs: 5_000, signal, plumbing: true });
            },
        });
        if (adapter.snapshotTurn && !adapter.snapshotBeforeLearner) {
            await takeSnapshot();
        }
        else if (!adapter.snapshotTurn) {
            lastStateKeys.set(bookkeepingKey(adapter, projectRoot), stateKeys);
        }
        let helpers;
        // RF-67 / RF-HELPERS-ONCE: offered exactly once per session through the shared gate;
        // RF-1114: a tool-mode turn must not consume it.
        const gateOpen = payload.kind !== "tool" && consumeHelpersSection();
        if (adapter.helpersAlways) {
            try {
                helpers = await adapter.helpersAlways(session, { gateOpen, payloadKind: payload.kind === "tool" ? "tool" : "script" });
            }
            catch {
                helpers = undefined;
            }
        }
        else if (gateOpen) {
            try {
                helpers = adapter.helpersFor ? await adapter.helpersFor(session) : adapter.helpersCatalog();
            }
            catch {
                helpers = undefined;
            }
        }
        const envelope = adapter.envelope({
            mcp: mcpSectionForTurn(projectRoot),
            env: adapter.envFor ? adapter.envFor(session, r) : adapter.env(),
            stateKeys,
            agentVersion: adapter.snapshotTurn ? agentVersion : currentAgentVersion(adapter, projectRoot),
            input: turnInput,
            output: adapter.outputFor ? adapter.outputFor(r, pipeline, session) : pipeline.turnOutput,
            helpers,
            learning: pipeline.learningSections.learning,
            situation: pipeline.learningSections.situation,
            recommendedActions: pipeline.learningSections.recommendedActions,
            context: pipeline.contextSection,
            reflection: pipeline.reflection,
            dump: dumpSection,
        }, { projectRoot });
        let extras = {};
        try {
            extras = adapter.recordExtras?.(session, r, ctx) ?? {};
        }
        catch {
            extras = {};
        }
        await recordLearnerTurn({
            projectRoot,
            language: adapter.language,
            code: turnInput,
            ok: r.ok,
            ...(r.ok ? {} : { error: r.error ?? "unknown" }),
            durationMs,
            rawOutput: r.value,
            envelope,
            reflection: pipeline.reflection,
            ...(pipeline.contextGeneral ? { contextGeneral: pipeline.contextGeneral } : {}),
            ...(pipeline.situationFresh ? { situationSection: pipeline.situationFresh } : {}),
            learningActive: pipeline.learningActive,
            signal,
            learnerPython: pipeline.learnerPython,
            dumpOk: dumpSection?.ok === true,
            ctx: ctx ?? {},
            ...(extras.indexRendered !== undefined ? { indexRendered: extras.indexRendered } : {}),
            ...(extras.turnEvent ? { turnEvent: extras.turnEvent } : {}),
        });
        if (adapter.afterEnvelope) {
            try {
                await adapter.afterEnvelope({ envelope, projectRoot, result: r, durationMs, stateKeys });
            }
            catch (e) {
                appendEvent(journalPathFor(projectRoot), {
                    event: "after_envelope_failed",
                    error: e instanceof Error ? e.message : String(e),
                });
            }
        }
        // RF-07: a failed script is REJECTED by the backends that own that contract, after the learner
        // record and BEFORE any truncation bookkeeping, with the capped envelope.
        if (!r.ok && adapter.rejectFailure)
            adapter.rejectFailure(envelope, projectRoot);
        // RF-04: truncate the model-facing text at 50KB / 2000 lines; the full
        // envelope stays in details.envelope and, when truncated, on disk.
        const truncation = adapter.truncateEnvelope
            ? adapter.truncateEnvelope(envelope)
            : truncateHead(envelope, {
                maxLines: DEFAULT_MAX_LINES,
                maxBytes: DEFAULT_MAX_BYTES,
            });
        let fullPath;
        if (truncation.truncated) {
            fullPath = path.join(projectRoot, ".agent", "last-full-output.log");
            fs.mkdirSync(path.dirname(fullPath), { recursive: true });
            fs.writeFileSync(fullPath, envelope, "utf8");
        }
        const baseOutput = truncation.truncated ? String(truncation.content) : envelope;
        const text = adapter.toolText
            ? adapter.toolText({ baseOutput, truncation, ...(fullPath ? { fullPath } : {}), payloadKind: payload.kind === "tool" ? "tool" : "script", result: r })
            : buildToolText({ ok: true, output: baseOutput, returns: [] }, truncation, fullPath);
        return {
            content: [{ type: "text", text }],
            details: adapter.buildDetails
                ? adapter.buildDetails({
                    ok: r.ok,
                    envelope,
                    stateKeys,
                    durationMs,
                    truncated: truncation.truncated === true,
                    ...(fullPath ? { fullPath } : {}),
                    result: r,
                })
                : {
                    backend: adapter.language,
                    version: adapter.versionHint,
                    ok: r.ok,
                    envelope,
                    ...(truncation.truncated ? { truncated: true } : {}),
                    ...(fullPath ? { fullPath } : {}),
                },
        };
    }
}
/**
 * Build the registered tool definition from an adapter. Every backend tool is
 * this call plus a data literal, so `name`/`label`/`parameters`/renderers can
 * never drift from the pipeline again.
 */
export function backendTurnTool(adapter) {
    return {
        name: adapter.toolName,
        label: adapter.toolLabel,
        description: adapter.description,
        promptSnippet: adapter.promptSnippet,
        promptGuidelines: adapter.promptGuidelines,
        parameters: Type.Object({
            code: Type.String({ description: adapter.codeDescription ?? `${adapter.providerName} source code to execute` }),
            timeout_ms: Type.Optional(Type.Integer({
                minimum: 100,
                maximum: 1_800_000,
                description: adapter.timeoutHint,
            })),
            ...(adapter.extraParams ?? {}),
        }),
        async execute(_toolCallId, params, signal, _onUpdate, ctx) {
            return runBackendTurn(adapter, params, signal, ctx);
        },
        renderCall(args, _theme) {
            return new (piTui().Text)(formatRenderCall(adapter.renderCallLabel, args), 0, 0);
        },
        renderResult(result, options, _theme) {
            const envelope = result.details?.envelope
                ?? result.content.find((c) => c.type === "text")?.text
                ?? "";
            const COLLAPSE_MIN_LINES = 25;
            const expanded = options?.expanded ?? envelope.split("\n").length <= COLLAPSE_MIN_LINES;
            const text = expanded ? envelope : formatCollapsedPreview(adapter, envelope);
            return adapter.renderMarkdown ? adapter.renderMarkdown(text) : new (piTui().Markdown)(text, 1, 1, markdownTheme());
        },
    };
}
