// tests/integration/clm/session-start-rehydrate-ctx.test.ts
// RF-W6-CTX: session_start rehydrates the CLM snapshot from the HOST CONTEXT's
// session manager (`ctx.sessionManager.getBranch()`), which is where pi exposes it.
// The ExtensionAPI object has no `sessionManager`; reading it there left every
// resumed session with an empty CLM snapshot.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import polyreplExtension from "../../../src/index.js";
import { resetClmProviderCacheForTests } from "../../../src/clm/provider.js";
import { getClmSnapshotForSession } from "../../../src/clm/live-context-tool.js";
import { LIVE_CONTEXT_STATE } from "../../../src/clm/state.js";
import { assumePiClmAbsent, cleanupPiClmAbsent } from "../../helpers/clm-absent.js";
function makePi() {
    const hooks = new Map();
    const pi = {
        registerTool: () => undefined,
        registerCommand: () => undefined,
        on: (ev, h) => hooks.set(ev, [...(hooks.get(ev) ?? []), h]),
        getActiveTools: () => [],
        getAllTools: () => [],
        setActiveTools: () => undefined,
    };
    return { pi, hooks };
}
const persisted = (text, revision) => ({
    customType: LIVE_CONTEXT_STATE,
    data: {
        enabled: true,
        revision,
        sourceDigest: "seed-" + revision,
        messages: [{ role: "user", content: [{ type: "text", text }], timestamp: 1 }],
    },
});
describe("RF-W6-CTX: CLM rehydration reads the host context session manager", () => {
    beforeEach(() => {
        assumePiClmAbsent();
        process.env.POLYREPL_CLM_PROVIDER = "polyrepl";
        resetClmProviderCacheForTests();
    });
    afterEach(() => {
        cleanupPiClmAbsent();
        delete process.env.POLYREPL_CLM_PROVIDER;
        resetClmProviderCacheForTests();
    });
    it.each([
        ["single persisted state", [persisted("alpha-marker", 3)], "alpha-marker"],
        ["latest of several states wins", [persisted("old-marker", 1), persisted("new-marker", 7)], "new-marker"],
    ])("RF-W6-CTX: %s is restored from ctx.sessionManager.getBranch()", async (_label, entries, marker) => {
        const sid = "rehydrate-" + marker;
        const { pi, hooks } = makePi();
        polyreplExtension(pi);
        const ctx = { cwd: process.cwd(), sessionManager: { getSessionId: () => sid, getBranch: () => entries } };
        for (const h of hooks.get("session_start") ?? [])
            await h({ reason: "resume" }, ctx);
        const snap = getClmSnapshotForSession(sid);
        expect(snap?.text ?? "").toContain(marker);
    });
    it("RF-W6-CTX: an empty branch leaves no snapshot (no fabricated state)", async () => {
        const sid = "rehydrate-empty";
        const { pi, hooks } = makePi();
        polyreplExtension(pi);
        const ctx = { cwd: process.cwd(), sessionManager: { getSessionId: () => sid, getBranch: () => [] } };
        for (const h of hooks.get("session_start") ?? [])
            await h({ reason: "startup" }, ctx);
        expect(getClmSnapshotForSession(sid)).toBeUndefined();
    });
});
