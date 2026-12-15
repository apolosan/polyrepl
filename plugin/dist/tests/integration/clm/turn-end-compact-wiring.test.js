// RF-CLM-WIRE-01..03: turn_end honors ctx.cwd; /polyrepl clm compact and the per-turn
// auto-compact act on the session snapshot instead of returning a hint.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import polyreplExtension from "../../../src/index.js";
import { registerClmSurface } from "../../../src/clm/wiring.js";
import { renderContextDocument } from "../../../src/clm/context-document.js";
import { MAX_DEBUG_LOG_BYTES } from "../../../src/clm/debug.js";
import { getClmSnapshotForSession, resetClmSessionForTests, setClmSnapshotForSession } from "../../../src/clm/live-context-tool.js";
import { assumePiClmAbsent, cleanupPiClmAbsent } from "../../helpers/clm-absent.js";
const SID = "wire-test-session";
const ctxFor = (cwd) => ({ cwd, sessionManager: { getSessionId: () => SID } });
function overflowSnapshot() {
    const messages = [{ role: "user", content: "u0", timestamp: 1 }];
    for (let i = 1; i <= 30; i++)
        messages.push({ role: "assistant", content: `a${i}`, timestamp: 1 + i });
    return renderContextDocument(messages, { revision: 1, documentSeed: "seed" });
}
function fakePi() {
    const hooks = new Map();
    const commands = new Map();
    const pi = {
        registerTool: () => { },
        registerCommand: (n, c) => void commands.set(n, c),
        on: (e, h) => void hooks.set(e, [...(hooks.get(e) ?? []), h]),
        appendEntry: () => { },
        getActiveTools: () => [],
        getAllTools: () => [],
        setActiveTools: () => { },
        sessionManager: { getBranch: () => [] },
    };
    const emit = async (e, payload, ctx) => {
        for (const h of hooks.get(e) ?? [])
            await h(payload, ctx);
    };
    return { pi, commands, emit };
}
beforeEach(() => {
    assumePiClmAbsent();
    process.env.POLYREPL_CLM = "on";
});
afterEach(() => {
    cleanupPiClmAbsent();
    delete process.env.POLYREPL_CLM;
    delete process.env.POLYREPL_DEBUG_LOG;
    resetClmSessionForTests(SID);
});
describe("RF-CLM-WIRE-01: turn_end uses ctx.cwd, never process.cwd()", () => {
    it("rotates the debug log under ctx.cwd when it exceeds the cap", async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "clm-wire-cwd-"));
        try {
            fs.mkdirSync(path.join(root, ".agent", "clm"), { recursive: true });
            const log = path.join(root, ".agent", "clm", "debug.log");
            fs.writeFileSync(log, "x".repeat(MAX_DEBUG_LOG_BYTES + 100));
            process.env.POLYREPL_DEBUG_LOG = "1";
            const fake = fakePi();
            polyreplExtension(fake.pi);
            await fake.emit("session_start", { reason: "startup" }, ctxFor(root));
            await fake.emit("turn_end", { turnIndex: 1 }, ctxFor(root));
            expect(fs.existsSync(`${log}.1`)).toBe(true);
        }
        finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
describe("RF-CLM-WIRE-02: /polyrepl clm compact compacts the session snapshot", () => {
    it("reports before/after block counts and stores the compacted snapshot", async () => {
        const fake = fakePi();
        registerClmSurface(fake.pi);
        setClmSnapshotForSession(SID, overflowSnapshot());
        const before = getClmSnapshotForSession(SID).blocks.length;
        const r = await fake.commands.get("clm").handler("compact", ctxFor());
        const after = getClmSnapshotForSession(SID).blocks.length;
        expect(r.ok).toBe(true);
        expect(after).toBeLessThan(before);
        expect(r.text).toContain(`${before}`);
        expect(r.text).toContain(`${after}`);
    });
    it("with no snapshot it says so and changes nothing", async () => {
        const fake = fakePi();
        registerClmSurface(fake.pi);
        const r = await fake.commands.get("clm").handler("compact", ctxFor());
        expect(r.ok).toBe(false);
        expect(r.text.toLowerCase()).toContain("no ");
        expect(getClmSnapshotForSession(SID)).toBeUndefined();
    });
});
describe("RF-CLM-WIRE-03: per-turn auto-compact reads the session snapshot", () => {
    it("compacts an overflowing turn although the turn_end event carries no snapshot", async () => {
        const fake = fakePi();
        registerClmSurface(fake.pi);
        setClmSnapshotForSession(SID, overflowSnapshot());
        const before = getClmSnapshotForSession(SID).blocks.length;
        await fake.emit("turn_end", { turnIndex: 1 }, ctxFor());
        expect(getClmSnapshotForSession(SID).blocks.length).toBeLessThan(before);
    });
    it("leaves a non-overflowing snapshot untouched", async () => {
        const fake = fakePi();
        registerClmSurface(fake.pi);
        const small = renderContextDocument([{ role: "user", content: "hi", timestamp: 1 }], { revision: 1, documentSeed: "s" });
        setClmSnapshotForSession(SID, small);
        await fake.emit("turn_end", { turnIndex: 1 }, ctxFor());
        expect(getClmSnapshotForSession(SID)).toBe(small);
    });
});
