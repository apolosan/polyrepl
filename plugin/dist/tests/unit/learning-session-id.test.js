/**
 * RF-SESSION-ID — the learning session identity MUST come from the host's REAL session.
 *
 * Regression pinned by this battery: `src/tools/pyrepl.ts` read `ctx.sessionId`, a field the
 * pi tool-execute context does NOT define. pi exposes `sessionManager` (a ReadonlySessionManager
 * whose Pick includes `getSessionId`), so the `?? proc-<pid>` fallback won EVERY turn. Because the
 * polyrepl kernel is persistent, `proc-<pid>` changes only when the pi HOST restarts, so the
 * learner's `sessions` gate (`min_sessions=3`) silently degenerated into "how many times pi was
 * restarted" and could never be satisfied by real work. Measured: 154 turns collapsed into 2
 * sessions (`proc-712731`, `proc-868618`), `blocked_by_gate={"sessions":2}`.
 *
 * Second invariant: when the real id is unavailable the fallback MUST be OBSERVABLE. A silent
 * fallback is precisely what let a wrong-but-plausible identity reach the gate unnoticed.
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { buildTelemetryRecord, resolveSessionId, } from "../../src/repl/learning-telemetry.js";
/** A host context shaped like pi's ExtensionContext subset used by the resolver. */
function hostWith(id) {
    return { sessionManager: { getSessionId: () => id } };
}
const PID = 4242;
const FALLBACK = `proc-${PID}`;
function readSrc(rel) {
    return readFileSync(path.resolve(process.cwd(), rel), "utf8");
}
describe("RF-SESSION-ID — host session identity is resolved from sessionManager, never from the process", () => {
    describe("S01-S05: the host session wins", () => {
        it("S01 — the id returned by sessionManager.getSessionId() is recorded VERBATIM", () => {
            const r = resolveSessionId(hostWith("3f9c1a7e-conv"), PID);
            expect(r.session).toBe("3f9c1a7e-conv");
        });
        it("S02 — a host-resolved id is reported as source=host with an empty degrade reason", () => {
            const r = resolveSessionId(hostWith("sess-abc"), PID);
            expect(r.source).toBe("host");
            expect(r.reason).toBe("");
        });
        it("S03 — REGRESSION: the same host session across TWO DIFFERENT processes stays ONE session", () => {
            // This is the exact production defect: identity must NOT vary with the process. Before the
            // fix, restarting pi minted a new `proc-<pid>` and the `sessions` gate counted restarts.
            const a = resolveSessionId(hostWith("one-conversation"), 1111);
            const b = resolveSessionId(hostWith("one-conversation"), 9999);
            expect(a.session).toBe(b.session);
            expect(a.session).toBe("one-conversation");
        });
        it("S04 — two different host sessions in the SAME process are two distinct sessions", () => {
            // /polyrepl does not restart the process but a new pi session does; identity follows the
            // session, not the pid.
            const a = resolveSessionId(hostWith("conv-A"), PID);
            const b = resolveSessionId(hostWith("conv-B"), PID);
            expect(a.session).not.toBe(b.session);
        });
        it("S05 — a stale ctx.sessionId cannot override the real sessionManager identity", () => {
            // Guards the fix: the wrong path was read BEFORE. If both exist, the real one must win.
            const ctx = Object.assign(hostWith("real-session"), { sessionId: "stale-field" });
            const r = resolveSessionId(ctx, PID);
            expect(r.session).toBe("real-session");
            expect(r.source).toBe("host");
        });
    });
    describe("S06-S17: the degradation ladder is explicit and reason-tagged", () => {
        it("S06 — no context at all falls back to the process id and says why", () => {
            const r = resolveSessionId(undefined, PID);
            expect(r.session).toBe(FALLBACK);
            expect(r.source).toBe("fallback");
            expect(r.reason).toBe("no-context");
        });
        it("S07 — a null context degrades identically to an absent one", () => {
            const r = resolveSessionId(null, PID);
            expect(r.session).toBe(FALLBACK);
            expect(r.reason).toBe("no-context");
        });
        it("S08 — a context without sessionManager degrades with a distinct reason", () => {
            const r = resolveSessionId({}, PID);
            expect(r.session).toBe(FALLBACK);
            expect(r.reason).toBe("no-session-manager");
        });
        it("S09 — a null sessionManager degrades with the same reason as a missing one", () => {
            const r = resolveSessionId({ sessionManager: null }, PID);
            expect(r.session).toBe(FALLBACK);
            expect(r.reason).toBe("no-session-manager");
        });
        it("S10 — a sessionManager without getSessionId degrades with its own reason", () => {
            const r = resolveSessionId({ sessionManager: {} }, PID);
            expect(r.session).toBe(FALLBACK);
            expect(r.reason).toBe("no-getter");
        });
        it("S11 — a non-callable getSessionId degrades instead of throwing", () => {
            // A hostile host: structurally wrong on purpose, so the resolver must survive it.
            const hostile = { sessionManager: { getSessionId: "not-a-function" } };
            const r = resolveSessionId(hostile, PID);
            expect(r.session).toBe(FALLBACK);
            expect(r.reason).toBe("no-getter");
        });
        it("S12 — a THROWING getSessionId degrades and never escapes the resolver", () => {
            const ctx = {
                sessionManager: {
                    getSessionId: () => {
                        throw new Error("session store unavailable");
                    },
                },
            };
            const r = resolveSessionId(ctx, PID);
            expect(r.session).toBe(FALLBACK);
            expect(r.source).toBe("fallback");
            expect(r.reason).toBe("getter-threw");
        });
        it("S13 — an empty-string id is NOT a session; it degrades", () => {
            const r = resolveSessionId(hostWith(""), PID);
            expect(r.session).toBe(FALLBACK);
            expect(r.reason).toBe("empty");
        });
        it("S14 — a whitespace-only id is NOT a session; it degrades", () => {
            const r = resolveSessionId(hostWith("   \t "), PID);
            expect(r.session).toBe(FALLBACK);
            expect(r.reason).toBe("empty");
        });
        it("S15 — a numeric id is not coerced into a session; it degrades", () => {
            const r = resolveSessionId(hostWith(12345), PID);
            expect(r.session).toBe(FALLBACK);
            expect(r.reason).toBe("not-a-string");
        });
        it("S16 — a null id is not a session; it degrades", () => {
            const r = resolveSessionId(hostWith(null), PID);
            expect(r.session).toBe(FALLBACK);
            expect(r.reason).toBe("not-a-string");
        });
        it("S17 — every degradation yields the process-scoped fallback shape", () => {
            const cases = [
                [undefined, "no-context"],
                [null, "no-context"],
                [{}, "no-session-manager"],
            ];
            for (const [ctx, reason] of cases) {
                const r = resolveSessionId(ctx, PID);
                expect(r.session).toBe(FALLBACK);
                expect(r.source).toBe("fallback");
                expect(r.reason).toBe(reason);
            }
        });
    });
    describe("S18-S19: identity hygiene", () => {
        it("S18 — surrounding whitespace is trimmed so a padded id is the SAME session", () => {
            const padded = resolveSessionId(hostWith("  conv-x  "), PID);
            const clean = resolveSessionId(hostWith("conv-x"), PID);
            expect(padded.session).toBe("conv-x");
            expect(padded.session).toBe(clean.session);
            expect(padded.source).toBe("host");
        });
        it("S19 — an id that trims to nothing is degraded, never recorded as a blank session", () => {
            const r = resolveSessionId(hostWith("  \n  "), PID);
            expect(r.reason).toBe("empty");
            expect(r.session).not.toBe("  \n  ");
        });
    });
    describe("S20-S22: purity and cost (RNF unit budget < 10 ms)", () => {
        it("S20 — resolution is deterministic and takes no hidden input", () => {
            const ctx = hostWith("stable");
            const first = resolveSessionId(ctx, PID);
            const second = resolveSessionId(ctx, PID);
            const third = resolveSessionId(ctx, PID);
            expect(second).toEqual(first);
            expect(third).toEqual(first);
        });
        it("S21 — resolving does not mutate the host context", () => {
            const ctx = hostWith("immutable");
            const before = JSON.stringify(ctx);
            resolveSessionId(ctx, PID);
            expect(JSON.stringify(ctx)).toBe(before);
        });
        it("S22 — 10k resolutions stay inside the unit budget and perform no I/O", () => {
            // Emphatically not a micro-benchmark for its own sake: pi offers `getSessionFile()` right
            // next to `getSessionId()`, so the realistic regression is someone reading that file from
            // disk inside the resolver. A per-call `readFileSync` blows far past this bound.
            const ctx = hostWith("perf");
            const started = performance.now();
            for (let i = 0; i < 10_000; i += 1)
                resolveSessionId(ctx, PID);
            expect(performance.now() - started).toBeLessThan(200);
        });
    });
    describe("S23-S26: call-site guards — the wrong path cannot come back", () => {
        it("S23 — pyrepl.ts must not read a phantom ctx.sessionId", () => {
            const src = readSrc("src/tools/pyrepl.ts");
            expect(src).not.toContain("ctx as { sessionId");
            expect(src).not.toMatch(/\?\.\s*sessionId\b/);
        });
        it("S24 — pyrepl.ts delegates identity to resolveSessionId", () => {
            const src = readSrc("src/tools/pyrepl.ts");
            expect(src).toContain("resolveSessionId");
        });
        it("S25 — pyrepl.ts keeps the process fallback in exactly ONE place (the resolver)", () => {
            const src = readSrc("src/tools/pyrepl.ts");
            const inlineFallbacks = src.match(/`proc-\$\{process\.pid\}`/g) ?? [];
            expect(inlineFallbacks).toHaveLength(0);
        });
        it("S26 — the ctx type handed to the tool keeps sessionManager, it is not erased", () => {
            // BOTH call sites used to narrow the type to `{ cwd?: string }`, which erased the very
            // field the resolver needs. The tsc gate caught pyrepl.ts after only polyrepl.ts was fixed.
            expect(readSrc("src/tools/polyrepl.ts")).toContain("sessionManager");
            expect(readSrc("src/tools/pyrepl.ts")).toContain("sessionManager");
        });
    });
    describe("S27-S29: the resolved identity and its provenance reach the telemetry record", () => {
        it("S27 — the host-resolved session lands in the record verbatim", () => {
            const r = resolveSessionId(hostWith("conv-telemetry"), PID);
            const rec = buildTelemetryRecord({
                script: "print(1)",
                session: r.session,
                sessionSource: r.source,
                turnIndex: 1,
                status: "ok",
                durationMs: 1,
            });
            expect(rec.session).toBe("conv-telemetry");
            expect(rec.session_source).toBe("host");
        });
        it("S28 — a degraded turn is marked in the record, so the fallback is never silent", () => {
            const r = resolveSessionId(undefined, PID);
            const rec = buildTelemetryRecord({
                script: "print(1)",
                session: r.session,
                sessionSource: r.source,
                turnIndex: 1,
                status: "ok",
                durationMs: 1,
            });
            expect(rec.session).toBe(FALLBACK);
            expect(rec.session_source).toBe("fallback");
        });
        it("S29 — provenance is omitted when the caller does not state it (pre-fix records stay valid)", () => {
            const rec = buildTelemetryRecord({
                script: "print(1)",
                session: "legacy",
                turnIndex: 1,
                status: "ok",
                durationMs: 1,
            });
            expect(rec.session).toBe("legacy");
            expect("session_source" in rec).toBe(false);
        });
    });
});
