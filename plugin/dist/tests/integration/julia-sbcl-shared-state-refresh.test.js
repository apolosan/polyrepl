// tests/integration/julia-sbcl-shared-state-refresh.test.ts
// RF-XLANG-03: the Julia and SBCL bridges are long-lived pooled sessions and
// used to read the canonical AGENT_STATE map only at boot. A key another REPL
// wrote mid-session was invisible until respawn. Real julia/sbcl binaries,
// no mocks. TDD: authored before the per-turn refresh implementation.
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { getJuliaSession, resetJuliaSessionsForTests } from "../../src/repl/julia-session.js";
import { getSbclSession, resetSbclSessionsForTests } from "../../src/repl/sbcl-session.js";
import { mergeSharedStateJson } from "../../src/shell/bridge.mjs";
const dirs = [];
function makeRoot() {
    const dir = mkdtempSync(join(tmpdir(), "jslisp-shared-refresh-"));
    dirs.push(dir);
    return dir;
}
function sharedPath(root) {
    return join(root, ".agent", "snapshots", "agent_state.json");
}
afterEach(() => {
    resetJuliaSessionsForTests();
    resetSbclSessionsForTests();
    for (const d of dirs)
        rmSync(d, { recursive: true, force: true });
    dirs.length = 0;
});
// @slow: real julia/sbcl binaries (boot cost is legitimate).
describe("JULIAREPL pooled-session shared-state refresh (RF-XLANG-03)", () => {
    it("RF-XLANG-03: a mid-session key from another REPL is visible on the next Julia turn", async () => {
        const root = makeRoot();
        const julia = getJuliaSession(root);
        const boot = await julia.execute('AGENT_STATE["local_julia"] = "local"');
        expect(boot.ok, boot.error).toBe(true);
        mergeSharedStateJson(sharedPath(root), { external_julia_key: "from-other", local_julia: "HOSTILE" });
        const read = await julia.execute('string(AGENT_STATE["external_julia_key"], "/", AGENT_STATE["local_julia"])');
        expect(read.ok, read.error).toBe(true);
        // RF-XLANG-05 (amends RF-XLANG-03): the newer shared value overwrites the stale local copy.
        expect(read.value).toBe("from-other/HOSTILE");
    }, 90_000);
});
describe("LISPREPL pooled-session shared-state refresh (RF-XLANG-03)", () => {
    it("RF-XLANG-03: a mid-session key from another REPL is visible on the next SBCL turn", async () => {
        const root = makeRoot();
        const lisp = getSbclSession(root);
        const boot = await lisp.execute('(state-set "local_sbcl" "local")');
        expect(boot.ok, boot.error).toBe(true);
        mergeSharedStateJson(sharedPath(root), { external_sbcl_key: "from-other", local_sbcl: "HOSTILE" });
        const read = await lisp.execute('(concatenate \'string (state-get "external_sbcl_key") "/" (state-get "local_sbcl"))');
        expect(read.ok, read.error).toBe(true);
        // RF-XLANG-05 (amends RF-XLANG-03): the newer shared value overwrites the stale local copy.
        expect(read.value).toContain("from-other/HOSTILE");
    }, 90_000);
});
