// RF-320: envelope.ts STATE block truncates AGENT_STATE key list at 20 (amended 2026-11-19: [MEMORY] carries the curated context)
// entries with a "..." suffix while preserving the total count.
// Prevents the [STATE] section from polluting the [PYREPL] / [LUAREPL]
// envelope output when AGENT_STATE grows large.
import { describe, expect, it } from "vitest";
import { buildEnvelope } from "../../src/repl/envelope.js";
const KEY_ENV = { lua: "5.5", rep: "lua5.5 -i", polyrepl: "0.10.8" };
describe("envelope.ts [STATE] display truncation (RF-320)", () => {
    it("RF-320: stateKeys.length <= 20 renders the full list without ellipsis", () => {
        const keys = Array.from({ length: 20 }, (_, i) => `key_${i}_descriptive`);
        const env = buildEnvelope({
            env: KEY_ENV,
            stateKeys: keys,
            agentVersion: 1,
            input: "x",
            output: "y",
        });
        // Find the [STATE] section body
        const m = env.match(/## \[STATE\]\n```text\n([\s\S]*?)```/);
        expect(m).not.toBeNull();
        const body = m[1];
        expect(body).toContain("key_0_descriptive");
        expect(body).toContain("key_19_descriptive");
        expect(body).not.toContain("...");
        expect(body).toMatch(/\(20 entries/);
    });
    it("RF-320: stateKeys.length > 20 truncates the list and appends '...'", () => {
        const keys = Array.from({ length: 205 }, (_, i) => `key_${i}_descriptive`);
        const env = buildEnvelope({
            env: KEY_ENV,
            stateKeys: keys,
            agentVersion: 1,
            input: "x",
            output: "y",
        });
        const m = env.match(/## \[STATE\]\n```text\n([\s\S]*?)```/);
        expect(m).not.toBeNull();
        const body = m[1];
        // First 20 keys visible
        expect(body).toContain("key_0_descriptive");
        expect(body).toContain("key_19_descriptive");
        // Keys beyond 20 NOT visible
        expect(body).not.toContain("key_20_descriptive,");
        // Ellipsis present
        expect(body).toMatch(/,\s*\.\.\./);
        // Total count preserved
        expect(body).toMatch(/\(205 entries/);
    });
    it("RF-320: empty stateKeys renders '(0 entries...)' without ellipsis", () => {
        const env = buildEnvelope({
            env: KEY_ENV,
            stateKeys: [],
            agentVersion: 1,
            input: "x",
            output: "y",
        });
        const m = env.match(/## \[STATE\]\n```text\n([\s\S]*?)```/);
        const body = m[1];
        expect(body).toMatch(/\(0 entries/);
        expect(body).not.toContain("...");
    });
    it("RF-320: exactly 21 keys triggers the truncation (boundary)", () => {
        const keys = Array.from({ length: 21 }, (_, i) => `key_${i}_descriptive`);
        const env = buildEnvelope({
            env: KEY_ENV,
            stateKeys: keys,
            agentVersion: 1,
            input: "x",
            output: "y",
        });
        const m = env.match(/## \[STATE\]\n```text\n([\s\S]*?)```/);
        const body = m[1];
        expect(body).toMatch(/,\s*\.\.\./);
        expect(body).toMatch(/\(21 entries/);
    });
});
