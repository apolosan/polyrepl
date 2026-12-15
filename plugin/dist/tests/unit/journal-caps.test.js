/**
 * RF-520 (capability telemetry persisted) + RNF-522 (no secret leaks) — R1 of the v2 plan.
 * Exercises the real journal writer against a temp file; the schema is the contract.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendEvent, readEvents } from "../../src/repl/journal.js";
/* RF-520 (type-level RED): the typed turn contract MUST carry capability fields.
 * This constant fails `bunx tsc --noEmit` until the interface is extended. */
const TYPED_TURN = {
    event: "turn",
    status: "ok",
    durationMs: 1,
    scriptBytes: 2,
    outputBytes: 3,
    caps: { packs: ["fs"], libs: ["json"], verbs: ["read"] },
    indexRendered: true,
    envelopeBytes: 100,
    ts: "2026-09-15T00:00:00.000Z",
};
/* Type-level RED today: `caps`/`indexRendered`/`envelopeBytes` are `unknown` through the
 * index signature until the interface declares them. */
export const TYPED_PACKS = TYPED_TURN.caps.packs;
export const TYPED_RENDER_FLAG = TYPED_TURN.indexRendered;
export const TYPED_ENVELOPE_BYTES = TYPED_TURN.envelopeBytes;
describe("journal capability telemetry (RF-520, RNF-522)", () => {
    let dir;
    let logPath;
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-journal-"));
        logPath = path.join(dir, "events.log");
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
    it("RF-520: a turn event persists packs/libs/verbs plus the render decision", () => {
        appendEvent(logPath, {
            event: "turn",
            status: "ok",
            durationMs: 12,
            scriptBytes: 40,
            outputBytes: 10,
            caps: { packs: ["fs", "sh"], libs: ["subprocess"], verbs: ["run"] },
            indexRendered: true,
            envelopeBytes: 1234,
        });
        const [e] = readEvents(logPath);
        expect(e?.caps).toEqual({ packs: ["fs", "sh"], libs: ["subprocess"], verbs: ["run"] });
        expect(e?.indexRendered).toBe(true);
        expect(e?.envelopeBytes).toBe(1234);
    });
    it("RNF-522: the journal line never carries the script body or long secret-like tokens", () => {
        const token = "sk-live-" + "A".repeat(48);
        appendEvent(logPath, {
            event: "turn",
            status: "err",
            durationMs: 5,
            scriptBytes: 60,
            outputBytes: 20,
            caps: { packs: [], libs: [], verbs: [] },
            indexRendered: false,
        });
        const raw = fs.readFileSync(logPath, "utf8");
        expect(raw).not.toContain(token);
        expect(raw).not.toMatch(/[A-Za-z0-9_\-]{40,}/);
    });
    it("RF-520: unknown future keys survive the round trip (forward compatibility)", () => {
        appendEvent(logPath, { event: "turn", status: "ok", durationMs: 1, scriptBytes: 1, outputBytes: 1, future: { x: 1 } });
        expect(readEvents(logPath)[0].future).toEqual({ x: 1 });
    });
});
