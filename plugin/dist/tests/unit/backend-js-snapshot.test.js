// RF-768: Snapshot dump/restore to .agent/snapshots/agent_state.js.
import { describe, expect, it } from "vitest";
import { JsBackend } from "../../src/repl/backend-js.js";
describe("backend-js snapshot (RF-768)", () => {
    it("RF-768: snapshotFileName returns agent_state.js (isolated from lua/py)", () => {
        const b = new JsBackend();
        expect(b.snapshotFileName()).toBe("agent_state.js");
    });
    it("RF-768: restoreSnippet is a single physical line (no embedded newlines)", () => {
        const b = new JsBackend();
        const snippet = b.restoreSnippet("/tmp/agent_state.js", "abcd1234");
        // The snippet body should be a single physical line per protocol (RF-01).
        const newlines = (snippet.match(/\n/g) ?? []).length;
        // Escaped \n is allowed in source strings; literal newlines are not.
        expect(snippet.includes("\n")).toBe(false);
        expect(newlines).toBe(0);
    });
    it("RF-768: dumpSnippet is a single physical line", () => {
        const b = new JsBackend();
        const snippet = b.dumpSnippet("/tmp/agent_state.js", "abcd1234");
        expect(snippet.includes("\n")).toBe(false);
    });
    it("RF-768: dumpSnippet handles jsonPath option (RF-93 parity)", () => {
        const b = new JsBackend();
        const withJson = b.dumpSnippet("/tmp/agent_state.js", "abcd1234", {
            jsonPath: "/tmp/agent_state.json",
        });
        // When jsonPath is set, the snippet must reference it (string-literal in JS source).
        expect(withJson).toContain("/tmp/agent_state.json");
    });
});
