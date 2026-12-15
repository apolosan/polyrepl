// tests/unit/rlm/backend-reasoning-top-level.test.ts
//
// RF-220 v4 — Reasoning Top-Level Fields Fallback for Sub-LLM Extraction.
//
// Background (v1/v2/v3): extractAssistantText already handles 6 priority tiers:
//   0. Plain-string content
//   0.5 Non-array object content
//   0.75 Top-level text/message/output/response
//   1. content array — text blocks
//   2. content array — thinking blocks (gated)
//   3. content array — toolCall / unknown (gated)
//
// v4 bug: pi-ai/openai-completions.js produces AssistantMessage with content:null
// + top-level reasoning_content/reasoning/reasoning_text for opencode-go/deepseek-v4-*
// and kimi-k2.6 in reasoning-only mode. v1/v2/v3 missed these fields.
//
// v4 fix (Decorator on extractFromTopLevelFields):
//   0.85. Reasoning top-level fields (text-like, with [non-text-fallback] marker)
//   0.90. reasoning_details sanitized via whitelist (drops signatures/encrypted/summary)
// EmptyResponseError remains the safety net for genuinely empty responses.
//
// Design patterns: Chain of Responsibility + Decorator + Null Object.
import { describe, expect, it } from "vitest";
import { extractAssistantText, THINKING_ONLY_MARKER } from "../../../src/rlm/backend.js";
describe("extractAssistantText — RF-220 v4 reasoning top-level fields", () => {
    // ====================== GROUP A: PRESERVED BEHAVIOR (5) ======================
    describe("Group A — preserved behavior (content non-null)", () => {
        it("A1: content as plain string returns trimmed text, no marker (RF-R01 sanity)", () => {
            expect(extractAssistantText({ content: "hello" })).toBe("hello");
        });
        it("A2: content as object {text} returns obj.text, no marker (RF-R01 sanity)", () => {
            expect(extractAssistantText({ content: { text: "from obj" } })).toBe("from obj");
        });
        it("A3: content as array of text blocks returns concatenated text, no marker (RF-R01 sanity)", () => {
            expect(extractAssistantText({ content: [{ type: "text", text: "abc" }] })).toBe("abc");
        });
        it("A4: content as array of thinking blocks returns [non-text-fallback]\\n... (RF-R01 sanity)", () => {
            const out = extractAssistantText({ content: [{ type: "thinking", thinking: "think" }] });
            expect(out).toBe(`${THINKING_ONLY_MARKER}\nthink`);
        });
        it("A5: content=null + top-level text returns top.text, no marker (RF-R01 sanity)", () => {
            expect(extractAssistantText({ content: null, text: "from top" })).toBe("from top");
        });
    });
    // ====================== GROUP B: REASONING STRING FIELDS (10) ======================
    describe("Group B — content null/empty/[] + reasoning string fields (RF-R01)", () => {
        it("B1: content=null + reasoning_content returns [non-text-fallback]\\n<text>", () => {
            expect(extractAssistantText({ content: null, reasoning_content: "r1" }))
                .toBe(`${THINKING_ONLY_MARKER}\nr1`);
        });
        it("B2: content=null + reasoning returns [non-text-fallback]\\n<text>", () => {
            expect(extractAssistantText({ content: null, reasoning: "r2" }))
                .toBe(`${THINKING_ONLY_MARKER}\nr2`);
        });
        it("B3: content=null + reasoning_text returns [non-text-fallback]\\n<text>", () => {
            expect(extractAssistantText({ content: null, reasoning_text: "r3" }))
                .toBe(`${THINKING_ONLY_MARKER}\nr3`);
        });
        it("B4: content='' + reasoning_content returns [non-text-fallback]\\n<text>", () => {
            expect(extractAssistantText({ content: "", reasoning_content: "r4" }))
                .toBe(`${THINKING_ONLY_MARKER}\nr4`);
        });
        it("B5: content=[] + reasoning_content returns [non-text-fallback]\\n<text>", () => {
            expect(extractAssistantText({ content: [], reasoning_content: "r5" }))
                .toBe(`${THINKING_ONLY_MARKER}\nr5`);
        });
        it("B6: reasoning_content takes precedence over reasoning (first non-empty wins)", () => {
            expect(extractAssistantText({ content: null, reasoning_content: "first", reasoning: "second" }))
                .toBe(`${THINKING_ONLY_MARKER}\nfirst`);
        });
        it("B7: reasoning takes precedence over reasoning_text (first non-empty wins)", () => {
            expect(extractAssistantText({ content: null, reasoning: "first", reasoning_text: "second" }))
                .toBe(`${THINKING_ONLY_MARKER}\nfirst`);
        });
        it("B8: whitespace-only reasoning_content throws EmptyResponseError", () => {
            expect(() => extractAssistantText({ content: null, reasoning_content: "   \n  \t  " }))
                .toThrow();
        });
        it("B9: empty string reasoning_content falls through to EmptyResponseError", () => {
            expect(() => extractAssistantText({ content: null, reasoning_content: "" })).toThrow();
        });
        it("B10: reasoning_details exceeding 50KB throws (RNF-S02 envelope saturation)", () => {
            const big = "y".repeat(60_000);
            expect(() => extractAssistantText({ content: null, reasoning_details: { x: big } }))
                .toThrow();
        });
    });
    // ====================== GROUP C: REASONING_DETAILS STRUCTURED (6) ======================
    describe("Group C — reasoning_details structured (RF-R02 + RNF-R01)", () => {
        it("C1: content=null + reasoning_details=[{type:'text',text:'detail'}] returns marker + JSON", () => {
            const out = extractAssistantText({ content: null, reasoning_details: [{ type: "text", text: "detail" }] });
            expect(out).toMatch(/^\[non-text-fallback\]/);
            expect(out).toContain("detail");
        });
        it("C2: content=null + reasoning_details={} throws EmptyResponseError", () => {
            expect(() => extractAssistantText({ content: null, reasoning_details: {} })).toThrow();
        });
        it("C3: reasoning_details=null/undefined falls through to EmptyResponseError", () => {
            expect(() => extractAssistantText({ content: null, reasoning_details: null })).toThrow();
            expect(() => extractAssistantText({ content: null, reasoning_details: undefined })).toThrow();
        });
        it("C4: reasoning_details Array vs Object handled symmetrically via JSON.stringify", () => {
            const arr = extractAssistantText({ content: null, reasoning_details: [{ a: 1 }] });
            const obj = extractAssistantText({ content: null, reasoning_details: { a: 1 } });
            expect(arr).toContain('\"a\":1');
            expect(obj).toContain('\"a\":1');
        });
        it("C5: reasoning_details with circular reference throws (RNF-R01 resilience)", () => {
            const circ = { a: 1 };
            circ.self = circ;
            expect(() => extractAssistantText({ content: null, reasoning_details: circ })).toThrow();
        });
        it("C6: reasoning_details with BigInt throws (RNF-R01 JSON.stringify fails gracefully)", () => {
            expect(() => extractAssistantText({
                content: null, reasoning_details: { value: 10n },
            })).toThrow();
        });
    });
    // ====================== GROUP D: PRECEDENCE (3) ======================
    describe("Group D — precedence (text > reasoning) (RF-R03)", () => {
        it("D1: content=null + text + reasoning_content → text wins", () => {
            expect(extractAssistantText({ content: null, text: "real", reasoning_content: "loser" }))
                .toBe("real");
        });
        it("D2: content={text} + reasoning_content → Priority 0.5 wins", () => {
            expect(extractAssistantText({ content: { text: "real" }, reasoning_content: "loser" }))
                .toBe("real");
        });
        it("D3: content=[{type:\'text\'}] + reasoning_content → Priority 1 wins", () => {
            expect(extractAssistantText({
                content: [{ type: "text", text: "real" }], reasoning_content: "loser",
            })).toBe("real");
        });
    });
    // ====================== GROUP E: SAFETY NET (12 — full 3x4 matrix) ======================
    describe("Group E — safety net preserved (RF-R04)", () => {
        const contents = [null, "", []];
        const states = [undefined, null, "", "   "];
        for (const c of contents) {
            for (const s of states) {
                it(`content=${JSON.stringify(c)} + reasoning=${JSON.stringify(s)} → throws`, () => {
                    expect(() => extractAssistantText({
                        content: c,
                        reasoning_content: s,
                        reasoning: s,
                        reasoning_text: s,
                        reasoning_details: undefined,
                    })).toThrow();
                });
            }
        }
    });
    // ====================== GROUP F: DOWNSTREAM CONTRACT (3) ======================
    describe("Group F — downstream marker contract (RF-R05)", () => {
        it("F1: reasoning tier returns text prefixed with [non-text-fallback]\\n", () => {
            const out = extractAssistantText({ content: null, reasoning_content: "thinking" });
            expect(out).toMatch(/^\[non-text-fallback\]\n/);
        });
        it("F2: text tier returns text WITHOUT marker prefix", () => {
            const out = extractAssistantText({ content: "real text" });
            expect(out).not.toMatch(/^\[non-text-fallback\]/);
        });
        it("F3: EmptyResponseError thrown with canonical English message", () => {
            expect(() => extractAssistantText({ content: null }))
                .toThrow(/EMPTY_RESPONSE: assistant message sem blocos de texto/);
        });
    });
    // ====================== GROUP G: SECURITY (3 — P-01) ======================
    describe("Group G — security: sanitize sensitive reasoning_details (RF-R06)", () => {
        it("G1: reasoning_details with \'encrypted\' field is rejected (no JSON.stringify leak)", () => {
            expect(() => extractAssistantText({
                content: null,
                reasoning_details: [{ type: "reasoning.encrypted", id: "sec-123", data: "binary" }],
            })).toThrow();
        });
        it("G2: reasoning_details with safe-type (reasoning.text) AND signature field is ACCEPTED (RF-220 v5 behavior change)", () => {
            // RF-220 v5 P-01: signature is now allowed when paired with a safe type discriminator
            // (reasoning.text, reasoning, reasoning.delta). This enables runtime payloads from
            // opencode-go/deepseek where reasoning_details carries legitimate signature metadata.
            const out = extractAssistantText({
                content: null,
                reasoning_details: [{ type: "reasoning.text", text: "ok", signature: "sig-xyz" }],
            });
            expect(out).toMatch(/^\[non-text-fallback\]/);
            expect(out).toContain("ok");
        });
        it("G3: reasoning_details with \'summary\' field is rejected", () => {
            expect(() => extractAssistantText({
                content: null,
                reasoning_details: [{ type: "reasoning.summary", summary: "internal" }],
            })).toThrow();
        });
    });
    // ====================== GROUP H: RUNTIME SHAPE (RF-220 v5) ======================
    // Reproduces the EXACT payload shape produced by pi-ai@0.85.1
    // openai-completions.js for opencode-go/deepseek-v4-1-flash reasoning-only.
    // Bug A from SUB_LLM_PROBLEM_02.md: sanitizeReasoningDetails blocks payloads
    // because the regex sensitiveKeys rejects the 'signature' key outright.
    describe("Group H — runtime shape from pi-ai@0.85.1 (RF-220 v5)", () => {
        it("H1: content=null + reasoning_content + reasoning_details with 'signature' field → returns reasoning_content (Bug A regression)", () => {
            // Exact shape from runtime trace: opencode-go deepseek-flash emits
            // reasoning_details with signature field for provider replay metadata.
            const out = extractAssistantText({
                role: "assistant",
                content: null,
                reasoning_content: "Let me think about X. The answer is Y.",
                reasoning_details: [
                    { type: "reasoning.text", text: "thinking content", signature: "sig-abc-123" },
                ],
                stopReason: "stop",
                usage: { input: 10, output: 50, cacheRead: 0, cacheWrite: 0, totalTokens: 60 },
            });
            expect(out).toBe("[non-text-fallback]\nLet me think about X. The answer is Y.");
        });
        it("H2: reasoning.encrypted type field alone → throws EmptyResponseError (security preserved)", () => {
            expect(() => extractAssistantText({
                role: "assistant",
                content: null,
                reasoning_details: [{ type: "reasoning.encrypted", id: "sec-123", data: "binary" }],
            })).toThrow();
        });
        it("H3: summary type field alone → throws EmptyResponseError (security preserved)", () => {
            expect(() => extractAssistantText({
                role: "assistant",
                content: null,
                reasoning_details: [{ type: "reasoning.summary", summary: "internal" }],
            })).toThrow();
        });
        it("H4: nested reasoning_details with safe type and signature → returns sanitized details", () => {
            const out = extractAssistantText({
                role: "assistant",
                content: null,
                reasoning_details: [
                    { type: "reasoning.text", text: "ok", signature: "valid-sig-123" },
                ],
            });
            expect(out).toMatch(/^\[non-text-fallback\]/);
            expect(out).toContain("ok");
        });
        it("H5: hard-blocked key 'key: secret' at top-level → throws EmptyResponseError", () => {
            expect(() => extractAssistantText({
                role: "assistant",
                content: null,
                reasoning_details: { key: "secret-value" },
            })).toThrow();
        });
    });
    // ====================== GROUP I: v6.85.1 REAL runtime shape (RF-220 v6) ======================
    // In pi-ai@0.85.1, reasoning_details are NOT a top-level field of AssistantMessage.
    // Instead they are JSON-stringified inside block.thinkingSignature of the thinking
    // content block. This Group reproduces the EXACT shape that the pi runtime delivers
    // in production (verified via diff between pi-ai 0.84.3 and 0.85.1 in node_modules).
    describe("Group I — pi-ai@0.85.1 v6 runtime shape (RF-220 v6)", () => {
        it("I1: content=[thinking] with thinkingSignature containing JSON-stringified reasoning_details → returns reasoning text", () => {
            // This is the ACTUAL shape produced by pi-ai 0.85.1 openai-completions.js for
            // opencode-go/deepseek-v4-1-flash reasoning-only. Note: reasoning_details is INSIDE
            // the thinking block's thinkingSignature (JSON-stringified), NOT at top level.
            const out = extractAssistantText({
                role: "assistant",
                content: [
                    {
                        type: "thinking",
                        thinking: "",
                        thinkingSignature: JSON.stringify([
                            { type: "reasoning.text", text: "deepseek-flash reasoning content" },
                        ]),
                    },
                ],
                stopReason: "stop",
                usage: { input: 10, output: 50, cacheRead: 0, cacheWrite: 0, totalTokens: 60 },
            });
            expect(out).toMatch(/^\[non-text-fallback\]/);
            expect(out).toContain("deepseek-flash reasoning content");
        });
        it("I2: content=[thinking] with thinkingSignature having multiple reasoning.text entries (post-merge v6)", () => {
            // In v0.85.1, streaming reasoning.text deltas are MERGED into logical entries.
            // The final thinkingSignature is JSON of the merged array.
            const out = extractAssistantText({
                role: "assistant",
                content: [
                    {
                        type: "thinking",
                        thinking: "",
                        thinkingSignature: JSON.stringify([
                            { type: "reasoning.text", text: " thinking content", signature: "sig-merged" },
                        ]),
                    },
                ],
                stopReason: "stop",
                usage: { input: 10, output: 50, cacheRead: 0, cacheWrite: 0, totalTokens: 60 },
            });
            expect(out).toMatch(/^\[non-text-fallback\]/);
            expect(out).toContain("thinking content");
        });
        it("I3: content=[thinking] with reasoning.encrypted in thinkingSignature → throws (security preserved)", () => {
            // Even if reasoning_details come through thinkingSignature (v0.85.1 way),
            // the sanitizer must still block reasoning.encrypted entries.
            expect(() => extractAssistantText({
                role: "assistant",
                content: [
                    {
                        type: "thinking",
                        thinking: "",
                        thinkingSignature: JSON.stringify([
                            { type: "reasoning.encrypted", id: "sec-123", data: "binary" },
                        ]),
                    },
                ],
                stopReason: "stop",
            })).toThrow();
        });
        it("I4: malformed JSON in thinkingSignature → falls through cleanly (no crash)", () => {
            // Robustness: if thinkingSignature is corrupted JSON, do NOT throw, fall through.
            const out = extractAssistantText({
                role: "assistant",
                content: [
                    { type: "thinking", thinking: "", thinkingSignature: "not-json{{{" },
                ],
                stopReason: "stop",
            });
            // No throw is the assertion; the result may be "" or marker; either is acceptable.
            expect(typeof out).toBe("string");
        });
        it("I5: prefers top-level reasoning_content when BOTH top-level AND thinkingSignature present (backward-compat with v0.84.3)", () => {
            // If both old (top-level reasoning_content) and new (thinkingSignature) are present,
            // prefer the top-level reasoning_content (more reliable signal).
            const out = extractAssistantText({
                role: "assistant",
                content: [
                    { type: "thinking", thinking: "", thinkingSignature: '[{"type":"reasoning.text","text":"from signature"}]' },
                ],
                reasoning_content: "from top-level reasoning_content",
                stopReason: "stop",
                usage: { input: 10, output: 50, cacheRead: 0, cacheWrite: 0, totalTokens: 60 },
            });
            expect(out).toBe("[non-text-fallback]\nfrom top-level reasoning_content");
        });
    });
});
