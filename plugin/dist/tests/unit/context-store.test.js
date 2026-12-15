// tests/unit/context-store.test.ts
//
// RF-207: every polyrepl execute MUST register the execution context in
//         AGENT_STATE under a mnemonic key derived from the action's
//         intent (using state.suggest_key semantics).
// RF-208: when registering, if a similar mnemonic key already exists
//         (semantic match by topic words), UPDATE it (not duplicate).
//         Otherwise create a new key.
// RF-209: context payloads are COMPACTED on registration (preview + hash
//         + meta; the body is dropped) and DECOMPRESSED on recovery
//         (full restoration when fullBody is provided externally; else
//         the preview is exposed as the body so the agent still sees a
//         meaningful summary).
//
// Design patterns (RF-160, AGENTS.md §10):
//   - Repository (key→compact map), Pure Function (each transform),
//     Strategy (kind taxonomy), Builder (mnemonic key generation).
import { describe, expect, it } from "vitest";
import { compactContext, decompressContext, findContextByTopic, iterateContexts, registerContext, recoverAllContexts, suggestMnemonicKey, } from "../../src/repl/context-store.js";
function makePayload(overrides) {
    return {
        kind: "edit",
        captured_at: "2026-08-29T12:00:00.000Z",
        intent: "fix pyrepl collapsed preview header reflects the active REPL tool",
        body: "Updated buildCollapsedPreview header to use the language hint from details.polyreplLanguage so the TUI shows PYREPL or LUAREPL consistently across every collapse/expand cycle. Also enforced that the rendered Markdown view keeps the [INPUT] fence intact even when the envelope is large, and verified that polyrepl-mutual-exclusion still picks one backend per turn without breaking the helper catalog one-shot gate.",
        meta: { files: ["src/repl/envelope.ts"], rf: "RF-93" },
        ...overrides,
    };
}
describe("RF-207: mnemonic key generation (state.suggest_key contract)", () => {
    it("RF-207.1: suggestMnemonicKey returns a >=12-char snake_case key with descriptor words", () => {
        const key = suggestMnemonicKey("pyrepl collapsed preview header reflects the active REPL tool", "fix", "RF-93");
        expect(key).toMatch(/^[a-z][a-z0-9_]*$/);
        expect(key.length).toBeGreaterThanOrEqual(12);
        expect(key).toContain("fix");
        expect(key).toContain("rf93");
    });
    it("RF-207.2: suggestMnemonicKey drops stopwords and keeps 3-4 significant words", () => {
        const key = suggestMnemonicKey("the agent has been doing a lot of inspection work in the repo", "analysis", "RF-94");
        expect(key).toContain("analysis");
        expect(key).toContain("rf94");
        expect(key).not.toMatch(/the_/);
        expect(key).not.toMatch(/_the/);
        expect(key).not.toMatch(/of_/);
    });
    it("RF-207.3: suggestMnemonicKey accepts title-only (no prefix, no RF)", () => {
        const key = suggestMnemonicKey("analysis of polyrepl scope and architecture");
        expect(key).toMatch(/^[a-z][a-z0-9_]*$/);
        expect(key.length).toBeGreaterThanOrEqual(12);
    });
});
describe("RF-209: compaction on registration, decompression on recovery", () => {
    it("RF-209.1: compactContext drops the body and keeps preview + hash + meta", () => {
        const compact = compactContext(makePayload());
        expect(compact.kind).toBe("edit");
        expect(compact.captured_at).toBe("2026-08-29T12:00:00.000Z");
        expect(compact.body_hash).toMatch(/^[0-9a-f]{16,}$/);
        expect(compact.preview.length).toBeGreaterThan(0);
        expect(compact.preview_tail.length).toBeGreaterThan(0);
        expect(compact.body_length).toBeGreaterThan(0);
        expect(compact.meta).toEqual({ files: ["src/repl/envelope.ts"], rf: "RF-93" });
        // The full body is NOT stored verbatim — only preview (first 200 chars) + preview_tail (last 100).
        // The preview INTENTIONALLY contains the body's beginning (that's the point of a preview).
        // The contract is that the body's MIDDLE is elided; we verify body_length + preview + preview_tail.
        expect(compact.body_length).toBeGreaterThan(200);
        expect(compact.preview).toContain("Updated buildCollapsedPreview");
        expect(compact.preview_tail.length).toBeGreaterThan(0);
        // The compact form must NOT carry the body's middle — verify the gap between preview and preview_tail.
        const reconstructed = compact.preview + compact.preview_tail;
        expect(reconstructed.length).toBeLessThan(compact.body_length);
    });
    it("RF-209.2: decompressContext without fullBody exposes the preview as the body (graceful degradation)", () => {
        const compact = compactContext(makePayload());
        const payload = decompressContext(compact);
        expect(payload.intent).toBe("fix pyrepl collapsed preview header reflects the active REPL tool");
        expect(payload.body).toContain(compact.preview);
        expect(payload.kind).toBe("edit");
    });
    it("RF-209.3: decompressContext with fullBody restores the original text when the hash matches", () => {
        const original = makePayload();
        const compact = compactContext(original);
        const restored = decompressContext(compact, original.body);
        expect(restored.body).toBe(original.body);
        expect(restored.intent).toBe(original.intent);
    });
    it("RF-209.4: decompressContext with fullBody whose hash mismatches is rejected (corruption guard)", () => {
        const original = makePayload();
        const compact = compactContext(original);
        const tampered = original.body + " tampered";
        expect(() => decompressContext(compact, tampered)).toThrow(/hash mismatch/i);
    });
    it("RF-209.5: compact form is JSON-serializable (passes the AGENT_STATE persistence contract)", () => {
        const compact = compactContext(makePayload());
        const round = JSON.parse(JSON.stringify(compact));
        expect(round.body_hash).toBe(compact.body_hash);
        expect(round.preview).toBe(compact.preview);
        expect(round.body_length).toBe(compact.body_length);
        expect(round.meta).toEqual(compact.meta);
    });
});
describe("RF-207: registerContext creates a new mnemonic-keyed entry", () => {
    it("RF-207.4: registerContext writes the compact form under a derived mnemonic key", () => {
        const state = {};
        const r = registerContext(state, makePayload({ rf: "RF-93" }));
        expect(r.action).toBe("created");
        expect(state[r.key]).toBeDefined();
        const stored = state[r.key];
        expect(stored.kind).toBe("edit");
        expect(stored.body_hash).toMatch(/^[0-9a-f]+$/);
        expect(stored.meta?.rf).toBe("RF-93");
    });
    it("RF-207.5: registerContext with different intents creates distinct keys", () => {
        const state = {};
        const a = registerContext(state, makePayload({ intent: "fix pyrepl preview header", rf: "RF-93" }));
        const b = registerContext(state, makePayload({ intent: "fix state suggest_key padding", rf: "RF-100" }));
        expect(a.key).not.toBe(b.key);
        expect(Object.keys(state).sort()).toEqual([a.key, b.key].sort());
    });
    it("RF-207.6: registration preserves all existing AGENT_STATE keys (no overwriting unrelated state)", () => {
        const state = { context: { turn: 1 }, AGENT_VERSION: 2 };
        const r = registerContext(state, makePayload());
        expect(state.context).toEqual({ turn: 1 });
        expect(state.AGENT_VERSION).toBe(2);
        expect(state[r.key]).toBeDefined();
    });
});
describe("RF-208: match-based update (semantic topic overlap)", () => {
    it("RF-208.1: registering a near-twin intent updates the existing entry (no duplicate)", () => {
        const state = {};
        const a = registerContext(state, makePayload({ intent: "fix pyrepl preview header alignment", rf: "RF-93" }));
        const aKey = a.key;
        expect(state).toHaveProperty(aKey);
        const b = registerContext(state, makePayload({ intent: "fix pyrepl preview header colorization", rf: "RF-93", captured_at: "2026-08-30T00:00:00.000Z" }));
        expect(b.action).toBe("updated");
        expect(b.key).toBe(aKey);
        // Same key, only one entry, updated captured_at + body.
        expect(Object.keys(state)).toEqual([aKey]);
        const stored = state[aKey];
        expect(stored.captured_at).toBe("2026-08-30T00:00:00.000Z");
    });
    it("RF-208.2: registering an unrelated intent creates a new key (no false-match)", () => {
        const state = {};
        const a = registerContext(state, makePayload({ intent: "fix pyrepl preview header", rf: "RF-93" }));
        const b = registerContext(state, makePayload({ intent: "add python helpers langchain agent loop", rf: "RF-205" }));
        expect(a.key).not.toBe(b.key);
        expect(Object.keys(state).sort()).toEqual([a.key, b.key].sort());
    });
    it("RF-208.3: findContextByTopic returns the matching entry when topic overlaps", () => {
        const state = {};
        registerContext(state, makePayload({ intent: "fix pyrepl preview header alignment", rf: "RF-93" }));
        const found = findContextByTopic(state, "fix pyrepl preview header colorization");
        expect(found).not.toBeNull();
        expect(found?.compact.meta?.rf).toBe("RF-93");
    });
    it("RF-208.4: findContextByTopic returns null when no entry overlaps", () => {
        const state = {};
        registerContext(state, makePayload({ intent: "fix pyrepl preview header", rf: "RF-93" }));
        expect(findContextByTopic(state, "totally unrelated topic like baking bread")).toBeNull();
    });
});
describe("RF-207/208/209: agent/subagent recovery via key iteration", () => {
    it("iterateContexts returns every registered compact entry with its key", () => {
        const state = {};
        const a = registerContext(state, makePayload({ intent: "fix pyrepl preview header", rf: "RF-93" }));
        const b = registerContext(state, makePayload({ intent: "fix state suggest_key padding", rf: "RF-100" }));
        const all = iterateContexts(state);
        expect(all.map((x) => x.key).sort()).toEqual([a.key, b.key].sort());
        for (const { compact } of all) {
            expect(compact.body_hash).toMatch(/^[0-9a-f]+$/);
            expect(compact.preview.length).toBeGreaterThan(0);
        }
    });
    it("recoverAllContexts without fullBodies exposes preview-as-body for every entry", () => {
        const state = {};
        const a = registerContext(state, makePayload({ intent: "fix pyrepl preview header", rf: "RF-93" }));
        const recovered = recoverAllContexts(state);
        expect(recovered.map((x) => x.key)).toEqual([a.key]);
        expect(recovered[0].payload.body).toContain(state[a.key].preview);
    });
    it("recoverAllContexts with fullBodies restores the original body when the hash matches", () => {
        const state = {};
        const a = registerContext(state, makePayload({ intent: "fix pyrepl preview header", rf: "RF-93" }));
        const compact = state[a.key];
        const recovered = recoverAllContexts(state, { [compact.body_hash]: makePayload().body });
        expect(recovered[0].payload.body).toBe(makePayload().body);
    });
    it("iterateContexts skips system keys (AGENT_VERSION) and the rolling context slot", () => {
        const state = {
            AGENT_VERSION: 2,
            context: { turn: 1 },
        };
        registerContext(state, makePayload({ intent: "fix pyrepl preview header", rf: "RF-93" }));
        const all = iterateContexts(state);
        for (const { key } of all) {
            expect(key).not.toBe("AGENT_VERSION");
            expect(key).not.toBe("context");
        }
    });
});
