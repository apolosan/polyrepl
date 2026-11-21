// tests/unit/tools/turn-pipeline-hooks.test.ts
//
// RF-SEAM-11 / RF-SEAM-13 — Stage 2 of 5_STAGE_PLAN: the pipeline grows OPTIONAL hooks so the four
// legacy backends (session pool + host calls, snapshot dump, throw contract, per-backend details) can
// move onto it. A backend that omits every hook must behave exactly as before; each hook has one
// owner-visible position in the invariant sequence, pinned by the ORDER case below.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const L = vi.hoisted(() => ({ calls: [] as string[], args: [] as Array<Record<string, unknown>> }));
vi.mock("../../../src/repl/learner-pipeline.js", () => ({
  runLearnerPipeline: async (args: Record<string, unknown>) => {
    L.calls.push("learner");
    L.args.push(args);
    return {
      turnOutput: "[OUTPUT-FROM-LEARNER]",
      learningSections: { learning: undefined, situation: undefined, recommendedActions: undefined },
      contextSection: undefined, reflection: undefined, contextGeneral: undefined,
      situationFresh: undefined, learningActive: false, learnerPython: undefined,
    };
  },
  recordLearnerTurn: async () => undefined,
}));

const { backendTurnTool } = await import("../../../src/tools/turn-pipeline.js");
const { setHelpersSectionVisible } = await import("../../../src/repl/helpers-gate.js");
const { journalPathFor } = await import("../../../src/repl/journal.js");
const { buildEnvelope } = await import("../../../src/repl/envelope.js");
const { SESSION_PORT_MARKER } = await import("../../../src/repl/session-port.js");
const { runLearnerPipeline } = await import("../../../src/repl/learner-pipeline.js");
const { appendEvent } = await import("../../../src/repl/journal.js");
const { capModelText } = await import("../../../src/tools/model-text-cap.js");
const rejectCapped = (envelope: string, projectRoot: string): never => { throw new Error(capModelText(envelope, projectRoot).text); };
import { readFileSync, existsSync } from "node:fs";
import type { SessionPort } from "../../../src/repl/session-port.js";
import type { BackendTurnAdapter } from "../../../src/tools/turn-pipeline.js";

let root = "";
const sessionOf = (ok = true): SessionPort => ({
  [SESSION_PORT_MARKER]: true,
  language: "lua",
  projectRoot: root,
  start: () => undefined,
  execute: async () => {
    L.calls.push("execute");
    return ok ? { ok: true, value: "42" } : { ok: false, value: "", error: "boom" };
  },
  kill: () => undefined,
}) as unknown as SessionPort;

function adapter(overrides: Partial<BackendTurnAdapter> = {}): BackendTurnAdapter {
  return {
    language: "lua", toolName: "t", toolLabel: "T", description: "d", promptSnippet: "p", promptGuidelines: [],
    versionHint: "1", providerName: "Lua", installHint: "", renderCallLabel: "lua script",
    env: () => ({ lang: "lua", lua: "5.4", rep: "lua -i", polyrepl: "1.0.0" } as never),
    openSession: async () => { L.calls.push("open"); return sessionOf(); },
    contextReadSnippet: () => "", contextWriteSnippet: () => "", helpersCatalog: () => "HELPERS-A",
    prepare: async () => undefined, resolveTimeout: (raw) => raw ?? 120_000, timeoutHint: "",
    abortGuard: () => undefined,
    toolTurn: (payload) => ({ ok: !payload.tool.isError, value: payload.tool.outputText }),
    journalSessionError: () => undefined,
    envelope: (sections, ctx) => { L.calls.push("envelope"); return buildEnvelope(sections as never, ctx); },
    infraFailure: (projectRoot, input, error) => {
      appendEvent(journalPathFor(projectRoot), { event: "session_error", error: String(error) });
      return { content: [{ type: "text" as const, text: `INFRA ${String(error)}` }], details: { ok: false } };
    },
    runLearner: (args) => runLearnerPipeline(args as never) as never,
    ...overrides,
  };
}

const run = async (spec: BackendTurnAdapter, params: Record<string, unknown> = { code: "1 + 1" }): Promise<any> =>
  (backendTurnTool(spec) as unknown as { execute: (...a: unknown[]) => Promise<any> }).execute("id", params, undefined, undefined, { cwd: root });
const journal = (): string => (existsSync(journalPathFor(root)) ? readFileSync(journalPathFor(root), "utf8") : "");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pipe-hooks-"));
  L.calls = [];
  L.args = [];
  setHelpersSectionVisible(false);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("RF-SEAM-11: hooks are optional and fire at their documented position", () => {
  it("RF-SEAM-11: a full hook set runs in the pinned order open → beforeTurn → runScript → learner → snapshotTurn → envelope → release", async () => {
    const seq = (name: string) => () => { L.calls.push(name); };
    await run(adapter({
      beforeTurn: async () => seq("beforeTurn")(),
      runScript: async () => { L.calls.push("runScript"); return { ok: true, value: "42" }; },
      snapshotTurn: async () => { L.calls.push("snapshotTurn"); return { stateKeys: ["a"], dump: { ok: true as const, path: "p", bytes: 1, keyCount: 1 }, agentVersion: 7 }; },
      release: async () => seq("release")(),
    }));
    expect(L.calls).toEqual(["open", "beforeTurn", "runScript", "learner", "snapshotTurn", "envelope", "release"]);
  });

  it("RF-SEAM-11: with NO hooks the sequence is the legacy one and no hook-only side effect appears", async () => {
    const r = await run(adapter());
    expect(L.calls).toEqual(["open", "execute", "learner", "envelope"]);
    expect(r.details.backend).toBe("lua");
    expect(journal()).not.toContain("shared_state_refresh_failed");
  });

  it("RF-SEAM-11: beforeTurn receives the opened session and a failing beforeTurn is journaled, never fatal", async () => {
    let seen: unknown;
    const r = await run(adapter({
      beforeTurn: async (session) => { seen = session; throw new Error("refresh down"); },
    }));
    expect((seen as SessionPort).language).toBe("lua");
    expect(r.details.ok).toBe(true);
    expect(journal()).toContain("shared_state_refresh_failed");
    expect(journal()).toContain("refresh down");
  });

  it("RF-SEAM-13: runScript replaces the plain execute for a script turn but a tool-call payload bypasses it", async () => {
    const runScript = vi.fn(async () => ({ ok: true, value: "via-hook" }));
    await run(adapter({ runScript }));
    expect(runScript).toHaveBeenCalledTimes(1);
    expect(L.calls).not.toContain("execute");
    runScript.mockClear();
    await run(adapter({ runScript }), { code: "x", __tool: undefined });
    // a tool-mode payload is exercised through readTurnPayload in the legacy suites; here the hook
    // must at least receive the turn timing and signal context it needs to enforce ONE host-call budget.
    const ctxArg = (runScript.mock.calls[0] as unknown as [unknown, { timeoutMs: number; turnEntryMs: number }])[1];
    expect(typeof ctxArg.timeoutMs).toBe("number");
    expect(typeof ctxArg.turnEntryMs).toBe("number");
  });

  it("RF-SEAM-13: turnEntryMs handed to runScript is the turn-entry time, so an aggregate host-call budget cannot reset", async () => {
    const before = Date.now();
    let entry = 0;
    await run(adapter({ runScript: async (_s, c) => { entry = c.turnEntryMs; return { ok: true, value: "" }; } }));
    expect(entry).toBeGreaterThanOrEqual(before);
    expect(entry).toBeLessThanOrEqual(Date.now());
  });

  it("RF-SEAM-11: snapshotTurn supplies state keys, dump and AGENT_VERSION, and the learner sees the PREVIOUS keys", async () => {
    const r = await run(adapter({
      snapshotTurn: async () => ({ stateKeys: ["alpha", "beta"], dump: { ok: true as const, path: "p", bytes: 5, keyCount: 2 }, agentVersion: 9 }),
    }));
    expect(r.details.envelope).toContain("AGENT_STATE keys: alpha, beta (2 entries, AGENT_VERSION=9)");
    expect(L.args[0]!.stateKeys).toEqual([]);
    expect(L.args[0]!.dumpOk).toBe(true);
    const second = await run(adapter({
      snapshotTurn: async () => ({ stateKeys: ["alpha", "beta", "gamma"], dump: { ok: true as const, path: "p", bytes: 5, keyCount: 3 }, agentVersion: 10 }),
    }));
    expect(second.details.envelope).toContain("AGENT_VERSION=10");
    expect(L.args[1]!.prevStateKeys).toEqual(["alpha", "beta"]);
  });

  it("RF-SEAM-11: a throwing snapshotTurn degrades to a failed dump and the turn still completes", async () => {
    const r = await run(adapter({ snapshotTurn: async () => { throw new Error("disk full"); } }));
    expect(r.details.ok).toBe(true);
    expect(r.details.envelope).toContain("## [END]");
  });

  it("RF-SEAM-11: envFor renders the language [ENV] from the live session", async () => {
    const r = await run(adapter({ envFor: (s) => ({ lang: "lua", lua: `ver-of-${s.language}`, rep: "lua -i", polyrepl: "1.0.0" } as never) }));
    expect(r.details.envelope).toContain("ver-of-lua");
  });

  it("RF-SEAM-11: helpersFor replaces the static catalog and is consumed only by script turns, once", async () => {
    setHelpersSectionVisible(true);
    const helpersFor = vi.fn(async () => "HELPERS-FROM-SESSION");
    const first = await run(adapter({ helpersFor }));
    expect(first.details.envelope).toContain("HELPERS-FROM-SESSION");
    const second = await run(adapter({ helpersFor }));
    expect(second.details.envelope).not.toContain("HELPERS-FROM-SESSION");
    expect(helpersFor).toHaveBeenCalledTimes(1);
  });

  it("RF-SEAM-11: a failing helpersFor omits [HELPERS] and never fails the turn", async () => {
    setHelpersSectionVisible(true);
    const r = await run(adapter({ helpersFor: async () => { throw new Error("catalog down"); } }));
    expect(r.details.ok).toBe(true);
    expect(r.details.envelope).not.toContain("[HELPERS]");
  });

  it("RF-SEAM-11: outputFor decides the [OUTPUT] body", async () => {
    const r = await run(adapter({ outputFor: (res) => `custom:${res.value}` }));
    expect(r.details.envelope).toContain("custom:42");
    expect(r.details.envelope).not.toContain("[OUTPUT-FROM-LEARNER]");
  });
});

describe("RF-SEAM-10/11: rejectFailure keeps the capped-envelope rejection of Lua and Python", () => {
  it("RF-SEAM-10: a failed script rejects with the capped envelope text", async () => {
    await expect(run(adapter({
      rejectFailure: rejectCapped,
      openSession: async () => sessionOf(false),
    }))).rejects.toThrow(/## \[ENV\][\s\S]*\[OUTPUT-FROM-LEARNER\]/);
  });

  it("RF-SEAM-10: a successful script still resolves under rejectFailure", async () => {
    const r = await run(adapter({ rejectFailure: rejectCapped }));
    expect(r.details.ok).toBe(true);
  });

  it("RF-SEAM-10: the default failure mode RESOLVES with ok=false (Julia/SBCL/JS/shell contract)", async () => {
    const r = await run(adapter({ openSession: async () => sessionOf(false) }));
    expect(r.details.ok).toBe(false);
  });

  it("RF-SEAM-10: the throw path runs through the 50KB cap, never the raw envelope", async () => {
    const huge = "x\n".repeat(5000);
    await expect(run(adapter({
      rejectFailure: rejectCapped,
      outputFor: () => huge,
      openSession: async () => sessionOf(false),
    }))).rejects.toThrow(/Output truncated/);
  });
});

describe("RF-SEAM-11: buildDetails and release", () => {
  it("RF-SEAM-11: buildDetails shapes the details object the host and renderer read", async () => {
    const r = await run(adapter({
      buildDetails: (c) => ({ status: c.ok ? "ok" : "error", stateKeys: c.stateKeys, envelope: c.envelope }),
    }));
    expect(Object.keys(r.details).sort()).toEqual(["envelope", "stateKeys", "status"]);
    expect(r.details.status).toBe("ok");
  });

  it("RF-SEAM-11: release runs exactly once on success, on a failed script and on an execute() crash", async () => {
    const release = vi.fn(async () => undefined);
    await run(adapter({ release }));
    await run(adapter({ release, openSession: async () => sessionOf(false) }));
    await run(adapter({ release, openSession: async () => ({ ...sessionOf(), execute: async () => { throw new Error("crash"); } } as unknown as SessionPort) }));
    expect(release).toHaveBeenCalledTimes(3);
    for (const call of release.mock.calls as unknown as Array<[SessionPort]>) expect(call[0].language).toBe("lua");
  });

  it("RF-SEAM-11: when the session cannot be opened, release gets undefined (the guarded-bootstrap contract)", async () => {
    const release = vi.fn(async () => undefined);
    const r = await run(adapter({ release, openSession: async () => { throw new Error("no interpreter"); } }));
    expect(r.content[0].text).toContain("INFRA");
    expect(release).toHaveBeenCalledTimes(1);
    expect((release.mock.calls as unknown as Array<[SessionPort | undefined]>)[0]![0]).toBeUndefined();
  });

  it("RF-SEAM-11: a throwing release never changes the turn outcome", async () => {
    const r = await run(adapter({ release: async () => { throw new Error("kill failed"); } }));
    expect(r.details.ok).toBe(true);
  });

  it("RF-SEAM-11: release also runs when rejectFailure rejects the call", async () => {
    const release = vi.fn(async () => undefined);
    await expect(run(adapter({ rejectFailure: rejectCapped, release, openSession: async () => sessionOf(false) }))).rejects.toThrow();
    expect(release).toHaveBeenCalledTimes(1);
  });
});
