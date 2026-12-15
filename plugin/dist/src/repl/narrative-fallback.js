// RF-NARR-RES (2026-11-08): deterministic, model-free content for the narrative sections.
//
// The [REFLECTION] and [SITUATION] sections are produced by a sub-LLM. When that call
// is unavailable (RLM off), fails (provider error/quota), or cannot start inside the
// narrative budget, the sections MUST still carry the turn evidence in plain prose.
// This module is the SINGLE spec of that text; the WASM core mirrors it byte-for-byte
// (crates/polyrepl-core/src/narrative.rs, op NARRATIVE_FALLBACK) and the TypeScript
// version is the executable specification when the core is unavailable.
//
// Rules: pure (no clock, RNG, IO), deterministic, and bounded by FALLBACK_TEXT_CAP
// CHARACTERS (the core mirrors the character cap, not the byte length).
//
// RF-WASM-06: when the WASM core is warm, the body is built by the core first
// (the golden corpus proves byte-for-byte parity); the TypeScript body below
// stays the specification and the fallback.
import { narrativeFallbackViaCoreSync } from "../wasm/sync-ops.js";
export const FALLBACK_TEXT_CAP = 1200;
function capChars(text) {
    const chars = Array.from(text);
    return chars.length <= FALLBACK_TEXT_CAP ? text : chars.slice(0, FALLBACK_TEXT_CAP).join("");
}
/** Deterministic [REFLECTION] body: the action line plus the turn evidence. */
export function buildReflectionFallback(input) {
    // RF-NARR-RES-06 / RF-WASM-06: WASM first when the core is warm; the
    // TypeScript body below stays the specification and the fallback.
    const viaCore = narrativeFallbackViaCoreSync("reflection", input);
    if (viaCore !== null)
        return viaCore;
    const lines = [
        input.actionLine,
        `- status: ${input.status}`,
        `- duration_ms: ${Math.trunc(input.durationMs)}`,
        `- input_bytes: ${Math.trunc(input.bytes)}`,
        `- output_bytes: ${Math.trunc(input.outputBytes)}`,
        `- state_diff: ${input.stateDiff}`,
        `- language: ${input.language}`,
        `- analysis: deterministic (no sub-LLM output)`,
        `- reason: ${input.reason}`,
    ];
    return capChars(lines.join("\n"));
}
/** Deterministic [SITUATION] body: the failure reason plus the facts already collected. */
export function buildSituationFallback(input) {
    // RF-NARR-RES-06 / RF-WASM-06: WASM first when the core is warm; the
    // TypeScript body below stays the specification and the fallback.
    const viaCore = narrativeFallbackViaCoreSync("situation", input);
    if (viaCore !== null)
        return viaCore;
    const lines = [input.reason, `- language: ${input.language}`];
    if (input.turn !== undefined)
        lines.push(`- turn: ${Math.trunc(input.turn)}`);
    if (input.envBody.trim() !== "")
        lines.push(`- env: ${input.envBody.trim()}`);
    if ((input.contextGeneral ?? "").trim() !== "") {
        lines.push(`- context: ${(input.contextGeneral ?? "").trim()}`);
    }
    lines.push("- interpretation: deterministic (no sub-LLM output)");
    return capChars(lines.join("\n"));
}
