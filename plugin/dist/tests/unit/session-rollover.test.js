// tests/unit/session-rollover.test.ts
//
// RF-03 / D38 / D39: managed session rollover — fresh session per turn with
// confirmed process-tree termination and exactly one tracked pre-warm.
//
// The per-turn teardown used to be fire-and-forget (kill() assigns a promise
// nobody awaits); every turn leaked an orphaned bridge.py + ipykernel pair.
// The rollover pool replaces it: evict the used session, await the confirmed
// end of its process tree, provision one tracked replacement. The completed
// turn's interpreter is NEVER reused.
//
// Fake sessions (injectable factory) + injectable timers throughout — no real
// sleeps, no real interpreter boot, except the marked (g) case (lua boots in
// ~100 ms on the supported host).
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { ReplSession, TurnSessionPool, ROLLOVER_IDLE_MS, ROLLOVER_SHUTDOWN_SETTLE_MS, terminateProcessTree, } from "../../src/repl/session.js";
import { useReplScriptMode } from "../helpers/repl-script-mode.js";
function makeTimers() {
    const pending = [];
    return {
        pending,
        setTimeoutFn: (fn, ms) => {
            const h = { fn, ms, cleared: false };
            pending.push(h);
            return h;
        },
        clearTimeoutFn: (h) => {
            h.cleared = true;
        },
        fireMs: (ms) => {
            for (const h of pending) {
                if (!h.cleared && h.ms === ms) {
                    h.cleared = true;
                    h.fn();
                }
            }
        },
    };
}
/** Deterministic fake session: controllable start/terminate, full call record. */
function makeFakeSession(opts = {}) {
    const s = {
        startCalls: 0,
        terminateCalls: 0,
        terminated: false,
        start: async () => {
            s.startCalls += 1;
            await (opts.startImpl ?? (async () => { }))();
        },
        terminate: async () => {
            s.terminateCalls += 1;
            const ok = await (opts.terminateImpl ?? (async () => true))();
            if (ok)
                s.terminated = true;
            return ok;
        },
    };
    return s;
}
async function flush(rounds = 10) {
    for (let i = 0; i < rounds; i += 1) {
        await new Promise((r) => setImmediate(r));
    }
}
function tmpRoot(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
describe("RF-03 D38(a): consecutive turns use different interpreters, second pays no boot", () => {
    it("two turns in one root use two sessions; the second consumes the pre-warm", async () => {
        const timers = makeTimers();
        const created = [];
        const pool = new TurnSessionPool({
            createSession: () => {
                const s = makeFakeSession();
                created.push(s);
                return s;
            },
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
        });
        const projectRoot = tmpRoot("roll-a-");
        try {
            const s1 = await pool.getSession(projectRoot);
            expect(created).toHaveLength(1);
            await pool.rollover(projectRoot, s1);
            await flush();
            const s2 = await pool.getSession(projectRoot);
            expect(s2).not.toBe(s1);
            expect(created).toHaveLength(2);
            expect(created[0].terminateCalls).toBe(1);
            expect(created[1].terminateCalls).toBe(0);
            await pool.shutdown();
        }
        finally {
            fs.rmSync(projectRoot, { recursive: true, force: true });
        }
    });
});
describe("RF-03 D38(b)/D39: confirmed termination precedes eviction", () => {
    it("the used session is confirmed gone BEFORE its pool entry is evicted", async () => {
        const timers = makeTimers();
        const pool = new TurnSessionPool({
            createSession: () => makeFakeSession(),
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
        });
        const projectRoot = tmpRoot("roll-b-");
        try {
            const used = makeFakeSession({
                terminateImpl: async () => {
                    // During termination the entry must still be tracked.
                    if (!pool.isTracked(projectRoot, used)) {
                        throw new Error("entry evicted before termination confirmed");
                    }
                    return true;
                },
            });
            await pool.rollover(projectRoot, used);
            expect(used.terminateCalls).toBe(1);
            expect(pool.isTracked(projectRoot, used)).toBe(false);
            await pool.shutdown();
        }
        finally {
            fs.rmSync(projectRoot, { recursive: true, force: true });
        }
    });
});
describe("RF-03 D38/D39: stale cleanup can never kill the replacement", () => {
    it("an old session's late termination leaves the newer session alive and tracked", async () => {
        const timers = makeTimers();
        const made = [];
        const pool = new TurnSessionPool({
            createSession: () => {
                const s = makeFakeSession();
                made.push(s);
                return s;
            },
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
        });
        const projectRoot = tmpRoot("roll-c-");
        try {
            let resolveOld;
            const old = makeFakeSession({
                terminateImpl: () => new Promise((resolve) => {
                    resolveOld = resolve;
                }),
            });
            made.push(old);
            const rolling = pool.rollover(projectRoot, old);
            await flush();
            // The replacement pre-warm completed while the old session was still dying.
            const replacement = await pool.getSession(projectRoot);
            expect(replacement).not.toBe(old);
            expect(pool.isTracked(projectRoot, replacement)).toBe(true);
            resolveOld(true);
            await rolling;
            expect(made).toHaveLength(2);
            expect(made[1].terminateCalls).toBe(0);
            expect(made[1].terminated).toBe(false);
            expect(pool.isTracked(projectRoot, replacement)).toBe(true);
            expect(pool.isTracked(projectRoot, old)).toBe(false);
            await pool.shutdown();
        }
        finally {
            fs.rmSync(projectRoot, { recursive: true, force: true });
        }
    });
});
describe("RF-03 D39: idle expiry disposes the unconsumed pre-warm", () => {
    it("a ready session nobody consumes is terminated after the idle bound", async () => {
        const timers = makeTimers();
        const made = [];
        const pool = new TurnSessionPool({
            createSession: () => {
                const s = makeFakeSession();
                made.push(s);
                return s;
            },
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
            idleMs: ROLLOVER_IDLE_MS,
        });
        const projectRoot = tmpRoot("roll-d-");
        try {
            const s1 = await pool.getSession(projectRoot);
            await pool.rollover(projectRoot, s1);
            await flush();
            // One replacement is now ready and tracked; nobody consumes it.
            expect(made).toHaveLength(2);
            expect(pool.isTracked(projectRoot, made[1])).toBe(true);
            timers.fireMs(ROLLOVER_IDLE_MS);
            await flush();
            expect(made[1].terminateCalls).toBe(1);
            expect(pool.isTracked(projectRoot, made[1])).toBe(false);
            await pool.shutdown();
        }
        finally {
            fs.rmSync(projectRoot, { recursive: true, force: true });
        }
    });
    it("a consumed pre-warm is NOT expired by its idle timer", async () => {
        const timers = makeTimers();
        const made = [];
        const pool = new TurnSessionPool({
            createSession: () => {
                const s = makeFakeSession();
                made.push(s);
                return s;
            },
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
            idleMs: ROLLOVER_IDLE_MS,
        });
        const projectRoot = tmpRoot("roll-d2-");
        try {
            const s1 = await pool.getSession(projectRoot);
            await pool.rollover(projectRoot, s1);
            await flush();
            const s2 = await pool.getSession(projectRoot);
            expect(made).toHaveLength(2);
            expect(s2).not.toBe(s1);
            timers.fireMs(ROLLOVER_IDLE_MS);
            await flush();
            expect(made[1].terminateCalls).toBe(0);
            await pool.shutdown();
        }
        finally {
            fs.rmSync(projectRoot, { recursive: true, force: true });
        }
    });
});
describe("RF-03 D39: shutdown terminates and awaits ready + pending pre-warm", () => {
    it("ready and in-flight sessions are both terminated; the pool closes", async () => {
        const timers = makeTimers();
        const bootsPerRoot = new Map();
        const made = [];
        const rootA = tmpRoot("roll-eA-");
        const rootB = tmpRoot("roll-eB-");
        const gatedRoots = new Set([rootB]);
        let releaseBoot;
        const pool = new TurnSessionPool({
            createSession: (root) => {
                const n = (bootsPerRoot.get(root) ?? 0) + 1;
                bootsPerRoot.set(root, n);
                // This root's pre-warm (second boot) never finishes on its own.
                const gated = gatedRoots.has(root) && n === 2;
                const s = makeFakeSession(gated
                    ? { startImpl: () => new Promise((resolve) => { releaseBoot = resolve; }) }
                    : {});
                made.push(s);
                return s;
            },
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
        });
        try {
            // Ready on A: turn + rollover, pre-warm completes. made = [A1, A2].
            const sA = await pool.getSession(rootA);
            await pool.rollover(rootA, sA);
            await flush();
            expect(pool.isTracked(rootA, made[1])).toBe(true);
            // Pending on B: turn + rollover, pre-warm boot hangs. made = [A1, A2, B1, B2].
            const sB = await pool.getSession(rootB);
            const rollingB = pool.rollover(rootB, sB);
            await flush();
            expect(made).toHaveLength(4);
            const shutting = pool.shutdown();
            await flush();
            // The settle bound fires; shutdown must not hang on the pending boot.
            timers.fireMs(ROLLOVER_SHUTDOWN_SETTLE_MS);
            await shutting;
            await rollingB;
            // Both used sessions were terminated exactly once.
            expect(made[0].terminateCalls).toBe(1);
            expect(made[2].terminateCalls).toBe(1);
            // The ready session was terminated and awaited.
            expect(made[1].terminated).toBe(true);
            // The late boot arrival self-terminates instead of leaking.
            releaseBoot();
            await flush();
            expect(made[3].terminateCalls).toBe(1);
            expect(made[3].terminated).toBe(true);
            // The pool is closed: no further hand-outs.
            await expect(pool.getSession(rootA)).rejects.toThrow();
        }
        finally {
            fs.rmSync(rootA, { recursive: true, force: true });
            fs.rmSync(rootB, { recursive: true, force: true });
        }
    });
});
describe("RF-03 D38: a failed pre-warm boot fails the turn exactly as today", () => {
    it("no half-installed session is left behind", async () => {
        const timers = makeTimers();
        const bootError = new Error("spawn ENOENT: no lua here");
        let boots = 0;
        const pool = new TurnSessionPool({
            createSession: () => makeFakeSession({
                startImpl: async () => {
                    boots += 1;
                    if (boots <= 2)
                        throw bootError;
                },
            }),
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
        });
        const projectRoot = tmpRoot("roll-f-");
        try {
            // Inline boot failure propagates the very error, twice in a row.
            await expect(pool.getSession(projectRoot)).rejects.toBe(bootError);
            await expect(pool.getSession(projectRoot)).rejects.toBe(bootError);
            // Nothing half-installed: the third boot succeeds and is usable.
            const s = await pool.getSession(projectRoot);
            expect(boots).toBe(3);
            await pool.rollover(projectRoot, s);
            await pool.shutdown();
        }
        finally {
            fs.rmSync(projectRoot, { recursive: true, force: true });
        }
    });
});
describe("RF-03 D38: the snapshot is written BEFORE the rollover starts", () => {
    it("lua turn persists AGENT_STATE before the used session is retired", async () => {
        const { luareplTool, resetSessionsForTests } = await import("../../src/tools/luarepl.js");
        const projectRoot = tmpRoot("roll-g-");
        useReplScriptMode(projectRoot);
        const order = [];
        const proto = TurnSessionPool.prototype;
        const savedRollover = proto.rollover;
        const savedSnapshot = ReplSession.prototype.persistSnapshot;
        proto.rollover = async function (root, used) {
            order.push("rollover-start");
            return savedRollover.call(this, root, used);
        };
        ReplSession.prototype.persistSnapshot = async function (...args) {
            order.push("snapshot");
            return savedSnapshot.apply(this, args);
        };
        try {
            const res = (await luareplTool.execute("t1", { code: "AGENT_STATE.x = 1" }, undefined, undefined, { cwd: projectRoot }));
            expect(res.content[0]?.text ?? "").toContain("1");
            expect(order).toContain("snapshot");
            expect(order).toContain("rollover-start");
            expect(order.indexOf("snapshot")).toBeLessThan(order.indexOf("rollover-start"));
            await resetSessionsForTests();
        }
        finally {
            proto.rollover = savedRollover;
            ReplSession.prototype.persistSnapshot = savedSnapshot;
            try {
                fs.rmSync(projectRoot, { recursive: true, force: true });
            }
            catch {
                /* ignore */
            }
        }
    }, 60_000);
});
describe("D39: terminateProcessTree confirms a real child is gone", () => {
    it("a detached child is SIGKILLed and confirmed gone", async () => {
        let child;
        try {
            child = spawn(process.execPath, ["-e", "setInterval(() => {}, 100000)"], {
                detached: true,
                stdio: "ignore",
            });
            child.unref();
            const pid = child.pid;
            expect(pid).toBeDefined();
            const confirmed = await terminateProcessTree(child, {
                graceMs: 50,
                confirmMs: 5_000,
                pollMs: 10,
            });
            expect(confirmed).toBe(true);
            if (pid !== undefined) {
                expect(() => process.kill(pid, 0)).toThrow();
            }
        }
        finally {
            try {
                child?.kill("SIGKILL");
            }
            catch {
                /* already gone */
            }
        }
    });
});
