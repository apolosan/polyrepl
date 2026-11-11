// tests/unit/mcp-turn-budget-refund.test.ts
//
// RF-NMCP-028 (amends RF-NMCP-020, owner approval 2026-11-11): a dispatch that fails
// BEFORE `tools/call` is sent (spawn / connect / tools/list failure) provably executed
// nothing, so the turn's single slot is REFUNDED and the failure journaled as
// `mcp_dispatch_error`. Any failure after `tools/call` was sent (timeout, rpc, isError)
// and every policy refusal (unknown server/tool, disabled) still burns the slot.
//
// Injected transport (no spawn): the contract under test is the POLICY at the
// McpManager.call() choke point plus the cross-process marker ledger.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { McpManager } from "../../src/mcp/manager.js";
import type { McpConfigResult, McpServerConfig } from "../../src/mcp/config.js";
import { McpTransportError, type McpErrorClass, type McpTransport } from "../../src/mcp/transport.js";
import {
  beginMcpTurn,
  consumeMcpTurnCall,
  endMcpTurn,
  refundMcpTurnCall,
  resetMcpTurnForTests,
  turnMarkerPath,
  type McpTurnBudget,
} from "../../src/mcp/turn-budget.js";
import { readEvents } from "../../src/repl/journal.js";

type Step = "ok" | { fail: McpErrorClass };

/** One scripted transport per connection: `list` scripts tools/list, `call` scripts tools/call. */
class ScriptedTransport implements McpTransport {
  alive = true;
  constructor(
    private readonly list: Step,
    private readonly call: Step,
    private readonly counters: { executions: number; callsSent: number },
  ) {}
  async request(method: string, params: unknown): Promise<unknown> {
    if (method === "tools/list") {
      if (this.list !== "ok") throw new McpTransportError(this.list.fail, `list failed: ${this.list.fail}`);
      return { tools: [{ name: "echo", description: "echoes", inputSchema: { type: "object" } }] };
    }
    if (method === "tools/call") {
      this.counters.callsSent += 1;
      if (this.call !== "ok") throw new McpTransportError(this.call.fail, `call failed: ${this.call.fail}`);
      this.counters.executions += 1;
      return { content: [{ type: "text", text: "echo:" + JSON.stringify((params as { arguments?: unknown }).arguments) }] };
    }
    return {};
  }
  close(): void {
    this.alive = false;
  }
}

const SERVER: McpServerConfig = {
  name: "fake",
  transport: "stdio",
  command: "unused",
  args: [],
  env: {},
  cwd: null,
  url: null,
  headers: {},
  timeoutMs: 2000,
  directTools: true,
  enabled: true,
  hidden: false,
  needsAuth: false,
  source: "/fixture/.pi/mcp.json",
};

let root = "";
let journalPath = "";
let turn: McpTurnBudget | null = null;
let counters = { executions: 0, callsSent: 0 };

/** Manager whose N-th connection uses the N-th scripted transport (last one repeats). */
function managerWith(script: Array<{ list: Step; call: Step }>): McpManager {
  let n = 0;
  return new McpManager({
    projectRoot: root,
    autoSweep: false,
    journalPath,
    loadConfig: (): McpConfigResult => ({ servers: [SERVER], warnings: [] }),
    transportFactory: () => {
      const s = script[Math.min(n, script.length - 1)]!;
      n += 1;
      return new ScriptedTransport(s.list, s.call, counters);
    },
  });
}

function dispatchErrors(): Array<Record<string, unknown>> {
  if (!fs.existsSync(journalPath)) return [];
  return (readEvents(journalPath) as Array<Record<string, unknown>>).filter((e) => e.event === "mcp_dispatch_error");
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-refund-"));
  journalPath = path.join(root, ".agent", "events.log");
  counters = { executions: 0, callsSent: 0 };
  resetMcpTurnForTests();
});

afterEach(() => {
  if (turn) endMcpTurn(turn);
  turn = null;
  resetMcpTurnForTests();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("RF-NMCP-028a: pre-send transport failure refunds the slot", () => {
  it.each<McpErrorClass>(["spawn", "timeout", "malformed", "rpc"])(
    "RF-NMCP-028a: a tools/list failure of class %s refunds — the retry in the SAME turn executes",
    async (cls) => {
      const manager = managerWith([
        { list: { fail: cls }, call: "ok" },
        { list: "ok", call: "ok" },
      ]);
      turn = beginMcpTurn({ projectRoot: root, id: `refund-${cls}` });

      const first = await manager.call("fake", "echo", { n: 1 });
      expect(first.ok).toBe(false);
      expect(first.error_class).toBe(cls);
      expect(counters.callsSent).toBe(0);

      const retry = await manager.call("fake", "echo", { n: 2 });
      expect(retry.ok).toBe(true);
      expect(retry.text).toContain('echo:{"n":2}');
      expect(counters.executions).toBe(1);
    },
  );

  it("RF-NMCP-028b: the refunded slot is still ONE slot — after the successful retry the next call is refused", async () => {
    const manager = managerWith([
      { list: { fail: "spawn" }, call: "ok" },
      { list: "ok", call: "ok" },
    ]);
    turn = beginMcpTurn({ projectRoot: root, id: "refund-single" });

    await manager.call("fake", "echo", { n: 1 });
    expect((await manager.call("fake", "echo", { n: 2 })).ok).toBe(true);
    const third = await manager.call("fake", "echo", { n: 3 });
    expect(third.ok).toBe(false);
    expect(third.error_class).toBe("turn_budget_exhausted");
    expect(counters.executions).toBe(1);
  });

  it("RF-NMCP-028c: the refund is journaled as mcp_dispatch_error with server, tool, error_class and refunded=true", async () => {
    const manager = managerWith([{ list: { fail: "spawn" }, call: "ok" }]);
    turn = beginMcpTurn({ projectRoot: root, id: "refund-journal" });

    await manager.call("fake", "echo", { secret: "never-logged" });
    const rows = dispatchErrors();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ server: "fake", tool: "echo", error_class: "spawn", refunded: true });
    // RNF security: argument VALUES never reach the journal.
    expect(fs.readFileSync(journalPath, "utf8")).not.toContain("never-logged");
  });

  it("RF-NMCP-028d: the marker file is removed on refund, so an out-of-process caller (env turn) can use the slot", async () => {
    const manager = managerWith([{ list: { fail: "spawn" }, call: "ok" }]);
    turn = beginMcpTurn({ projectRoot: root, id: "refund-marker" });

    await manager.call("fake", "echo", {});
    expect(fs.existsSync(turnMarkerPath(turn))).toBe(false);
    // the CLI shim of shell/Julia/Lisp consumes through the SAME on-disk ledger
    expect(consumeMcpTurnCall({ id: turn.id, dir: turn.dir }).ok).toBe(true);
    expect(consumeMcpTurnCall({ id: turn.id, dir: turn.dir }).ok).toBe(false);
  });
});

describe("RF-NMCP-028e: post-send failures and refusals still burn the slot", () => {
  it.each<McpErrorClass>(["timeout", "rpc", "spawn"])(
    "RF-NMCP-028e: a tools/call failure of class %s (request already sent) is NOT refunded",
    async (cls) => {
      const manager = managerWith([
        { list: "ok", call: { fail: cls } },
        { list: "ok", call: "ok" },
      ]);
      turn = beginMcpTurn({ projectRoot: root, id: `burn-${cls}` });

      const first = await manager.call("fake", "echo", { n: 1 });
      expect(first.ok).toBe(false);
      expect(counters.callsSent).toBe(1);

      const retry = await manager.call("fake", "echo", { n: 2 });
      expect(retry.error_class).toBe("turn_budget_exhausted");
      expect(counters.callsSent).toBe(1);
      expect(dispatchErrors()).toHaveLength(0);
    },
  );

  it("RF-NMCP-028f: a pre-send failure OUTSIDE a polyrepl turn journals but leaves the legacy path unlimited", async () => {
    const manager = managerWith([
      { list: { fail: "spawn" }, call: "ok" },
      { list: "ok", call: "ok" },
    ]);
    expect((await manager.call("fake", "echo", {})).ok).toBe(false);
    expect((await manager.call("fake", "echo", {})).ok).toBe(true);
    expect((await manager.call("fake", "echo", {})).ok).toBe(true);
    expect(dispatchErrors()).toEqual([expect.objectContaining({ error_class: "spawn", refunded: false })]);
  });
});

describe("RF-NMCP-028g: refundMcpTurnCall ledger contract", () => {
  it("RF-NMCP-028g: refund restores exactly one slot and is idempotent (double refund never adds allowance)", () => {
    turn = beginMcpTurn({ projectRoot: root, id: "ledger" });
    expect(consumeMcpTurnCall().ok).toBe(true);
    expect(refundMcpTurnCall()).toBe(true);
    expect(refundMcpTurnCall()).toBe(false);
    expect(consumeMcpTurnCall().ok).toBe(true);
    expect(consumeMcpTurnCall().ok).toBe(false);
  });

  it("RF-NMCP-028g: refund with no active turn is a no-op that never throws", () => {
    expect(refundMcpTurnCall()).toBe(false);
  });

  it("RF-NMCP-028g: refund of one turn never frees another turn's marker", () => {
    const other: McpTurnBudget = { id: "other-turn", dir: path.join(root, ".agent", "mcp", "turns") };
    expect(consumeMcpTurnCall(other).ok).toBe(true);
    turn = beginMcpTurn({ projectRoot: root, id: "mine" });
    expect(refundMcpTurnCall()).toBe(false);
    expect(fs.existsSync(turnMarkerPath(other))).toBe(true);
    expect(consumeMcpTurnCall(other).ok).toBe(false);
  });
});
