/**
 * tests/unit/mcp-broker-spawn.test.ts
 *
 * RF-CONF-12 — host-side broker bootstrap: kill switch, idempotence, env contract,
 * and the entry-point resolution (src vs dist). The spawn is injected, so no process
 * is ever started by this battery.
 */
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  brokerEntryPath,
  ensureMcpBroker,
  resetBrokerForTests,
  type BrokerDeps,
} from "../../src/mcp/broker-spawn.js";

const spawned: Array<{ bin: string; args: string[]; env: Record<string, string | undefined> }> = [];

function deps(overrides: Partial<BrokerDeps> = {}): BrokerDeps {
  return {
    spawn: (bin, args, env) => {
      spawned.push({ bin, args, env });
      return { unref: () => undefined, pid: 4242 } as never;
    },
    execPath: "/usr/bin/node",
    entryPath: "/opt/polyrepl/dist/mcp/broker.js",
    env: {},
    ...overrides,
  };
}

afterEach(() => {
  resetBrokerForTests();
  spawned.length = 0;
});

describe("RF-CONF-12: ensureMcpBroker", () => {
  it("spawns exactly once per project root and exports the socket contract", () => {
    const env: NodeJS.ProcessEnv = {};
    const d = deps({ env });
    const first = ensureMcpBroker("/tmp/proj-a", d);
    const second = ensureMcpBroker("/tmp/proj-a", d);
    expect(spawned).toHaveLength(1);
    expect(first).toEqual(second);
    expect(first!.socketPath).toMatch(/\.sock$/);
    expect(first!.token).toMatch(/^[0-9a-f]{32}$/);
    expect(env.POLYREPL_MCP_SOCK).toBe(first!.socketPath);
    expect(env.POLYREPL_MCP_SOCK_TOKEN).toBe(first!.token);
    const call = spawned[0]!;
    expect(call.args.join(" ")).toContain("--project-root /tmp/proj-a");
    expect(call.env.POLYREPL_MCP_PROJECT_ROOT).toBe("/tmp/proj-a");
    expect(call.env.POLYREPL_MCP_SOCK_TOKEN).toBe(first!.token);
  });

  it("is disabled by POLYREPL_MCP_SOCKET=0 and by POLYREPL_MCP=0", () => {
    const env: NodeJS.ProcessEnv = {};
    expect(ensureMcpBroker("/tmp/proj-b", deps({ env, processEnv: { POLYREPL_MCP_SOCKET: "0" } }))).toBeNull();
    expect(ensureMcpBroker("/tmp/proj-b", deps({ env, processEnv: { POLYREPL_MCP: "0" } }))).toBeNull();
    expect(spawned).toHaveLength(0);
    expect(env.POLYREPL_MCP_SOCK).toBeUndefined();
  });

  it("keeps one broker per root (independent sockets)", () => {
    const env: NodeJS.ProcessEnv = {};
    const d = deps({ env });
    const a = ensureMcpBroker("/tmp/proj-c", d);
    const b = ensureMcpBroker("/tmp/proj-d", d);
    expect(spawned).toHaveLength(2);
    expect(a!.socketPath).not.toBe(b!.socketPath);
  });

  it("survives a throwing spawn without breaking the turn", () => {
    const env: NodeJS.ProcessEnv = {};
    const d = deps({
      env,
      spawn: () => {
        throw new Error("EPERM");
      },
    });
    expect(ensureMcpBroker("/tmp/proj-e", d)).toBeNull();
    expect(env.POLYREPL_MCP_SOCK).toBeUndefined();
  });

  it("refuses a TypeScript entry under Node (no broken broker processes)", () => {
    const env: NodeJS.ProcessEnv = {};
    const d = deps({ env, entryPath: "/opt/polyrepl/src/mcp/broker.ts", runtime: "node" });
    expect(ensureMcpBroker("/tmp/proj-ts", d)).toBeNull();
    expect(spawned).toHaveLength(0);
    expect(env.POLYREPL_MCP_SOCK).toBeUndefined();
  });

  it("resolves the entry from the module location (src -> .ts, dist -> .js)", () => {
    expect(brokerEntryPath("file:///opt/polyrepl/src/mcp/broker-spawn.ts")).toBe(
      path.resolve("/opt/polyrepl/src/mcp/broker.ts"),
    );
    expect(brokerEntryPath("file:///opt/polyrepl/dist/mcp/broker-spawn.js")).toBe(
      path.resolve("/opt/polyrepl/dist/mcp/broker.js"),
    );
  });
});
