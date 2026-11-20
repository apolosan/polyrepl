// RF-GOAL-KEY-01..RF-GOAL-TTL-07: per-agent GOAL storage (plan section 12).
// RED first: every assertion fails against the project-wide GOAL store.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as goalStore from "../../../src/repl/goal-store.js";
import * as goalState from "../../../src/repl/goal-state.js";

const store = goalStore as unknown as {
  resolveAgentKey(input?: { sessionId?: unknown; terminalId?: unknown; pid?: unknown }): string | undefined;
  recallGoal(root: string, agentKey?: string): unknown | null;
  rememberGoal(goal: unknown, root: string, agentKey?: string): void;
  clearGoal(root: string, agentKey?: string): void;
  pruneExpiredGoals(root: string, nowMs?: number, ttlMs?: number): number;
};
const state = goalState as unknown as {
  isValidAgentKey(key: unknown): boolean;
  isGoalExpired(updatedAt: unknown, nowMs: number, ttlMs?: number): boolean;
};

let root = "";
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "goal-agent-")); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

function goal(text: string) {
  return {
    active: true as const,
    text,
    origin: "explicit" as const,
    criteria: ["criterion " + text],
    status: "active" as const,
    createdAt: "2026-11-20T00:00:00Z",
    turnId: "t1",
  };
}

function textOf(value: unknown): string {
  return (value as { text: string }).text;
}

describe("RF-GOAL-KEY-01: one stable, safe key per agent", () => {
  it("RF-GOAL-KEY-01: session id wins, then HC_TERMINAL_ID, then pid", () => {
    expect(store.resolveAgentKey({ sessionId: "session-42", terminalId: "terminal-7", pid: 123 })).toBe("session-42");
    expect(store.resolveAgentKey({ sessionId: "", terminalId: "terminal-7", pid: 123 })).toBe("terminal-7");
    expect(store.resolveAgentKey({ sessionId: undefined, terminalId: undefined, pid: 123 })).toBe("123");
  });

  it("RF-GOAL-KEY-01: empty, traversal and separator keys are rejected", () => {
    for (const bad of ["", "/", "..", "../evil", "a/b", "a\\b", "a\u0000b"]) {
      expect(state.isValidAgentKey(bad)).toBe(false);
    }
    expect(state.isValidAgentKey("session-42")).toBe(true);
    expect(store.resolveAgentKey({ sessionId: "../evil", terminalId: "terminal-7", pid: 123 })).toBe("terminal-7");
  });
});

describe("RF-GOAL-ISOLATION-02: agent files never share an objective", () => {
  it("RF-GOAL-ISOLATION-02: A reads X, B reads Y in the same project", () => {
    store.rememberGoal(goal("objective X"), root, "agent-a");
    store.rememberGoal(goal("objective Y"), root, "agent-b");
    expect(textOf(store.recallGoal(root, "agent-a")!)).toBe("objective X");
    expect(textOf(store.recallGoal(root, "agent-b")!)).toBe("objective Y");
    expect(fs.existsSync(path.join(root, ".agent", "goals", "agent-a.json"))).toBe(true);
    expect(fs.existsSync(path.join(root, ".agent", "goals", "agent-b.json"))).toBe(true);
  });
});

describe("RF-GOAL-CLEAR-03: clear is scoped to the calling agent", () => {
  it("RF-GOAL-CLEAR-03: clearing A leaves B untouched", () => {
    store.rememberGoal(goal("objective X"), root, "agent-a");
    store.rememberGoal(goal("objective Y"), root, "agent-b");
    store.clearGoal(root, "agent-a");
    expect(store.recallGoal(root, "agent-a")).toBeNull();
    expect(textOf(store.recallGoal(root, "agent-b")!)).toBe("objective Y");
  });
});

describe("RF-GOAL-CONCURRENCY-04: parallel writers keep every agent file intact", () => {
  it("RF-GOAL-CONCURRENCY-04: 12 distinct keys written in parallel all round-trip", async () => {
    const keys = Array.from({ length: 12 }, (_, i) => "writer-" + i);
    await Promise.all(keys.map((k) => Promise.resolve(store.rememberGoal(goal("objective " + k), root, k))));
    for (const k of keys) {
      const file = path.join(root, ".agent", "goals", k + ".json");
      expect(fs.existsSync(file)).toBe(true);
      expect(textOf(store.recallGoal(root, k)!)).toBe("objective " + k);
    }
  });
});

describe("RF-GOAL-ENVELOPE-05: one agent's objective never enters another's section", () => {
  it("RF-GOAL-ENVELOPE-05: B's result block is empty while A has an active goal", () => {
    store.rememberGoal(goal("SECRET AGENT A"), root, "agent-a");
    expect(goalState.goalResultBlock(store.recallGoal(root, "agent-b") as never)).toBe("");
  });
});

describe("RF-GOAL-LEGACY-06: the shared goal is a one-time seed", () => {
  it("RF-GOAL-LEGACY-06: a legacy goal seeds an agent once and is never rewritten", () => {
    goalStore.rememberGoal(goal("legacy objective"), root);
    const shared = path.join(root, ".agent", "polyrepl-state.json");
    const before = fs.readFileSync(shared, "utf8");
    expect(textOf(store.recallGoal(root, "agent-a")!)).toBe("legacy objective");
    store.rememberGoal(goal("objective A"), root, "agent-a");
    expect(textOf(store.recallGoal(root, "agent-a")!)).toBe("objective A");
    expect(fs.readFileSync(shared, "utf8")).toBe(before);
    expect(textOf(goalStore.recallGoal(root)!)).toBe("legacy objective");
  });
});

describe("RF-GOAL-TTL-07: stale agent files are pruned at session open", () => {
  it("RF-GOAL-TTL-07: expired file removed, fresh file preserved", () => {
    expect(typeof store.pruneExpiredGoals).toBe("function");
    store.rememberGoal(goal("fresh"), root, "fresh");
    store.rememberGoal(goal("stale"), root, "stale");
    const staleFile = path.join(root, ".agent", "goals", "stale.json");
    const raw = JSON.parse(fs.readFileSync(staleFile, "utf8")) as Record<string, unknown>;
    raw.updatedAt = "2026-01-01T00:00:00Z";
    fs.writeFileSync(staleFile, JSON.stringify(raw), "utf8");
    const removed = store.pruneExpiredGoals(root, Date.parse("2026-11-20T00:00:00Z"));
    expect(removed).toBe(1);
    expect(fs.existsSync(staleFile)).toBe(false);
    expect(textOf(store.recallGoal(root, "fresh")!)).toBe("fresh");
    expect(state.isGoalExpired("2026-01-01T00:00:00Z", Date.parse("2026-11-20T00:00:00Z"))).toBe(true);
  });
});
