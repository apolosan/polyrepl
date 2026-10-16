// tests/unit/envelope-dump-shared.test.ts
// RF-XLANG-04: the [DUMP] section of every envelope gains an optional `shared`
// segment reporting the canonical cross-REPL merge (success: path+keys,
// failure: ERROR) WITHOUT changing the legacy body when the field is absent.
import { describe, expect, it } from "vitest";
import { buildEnvelope } from "../../src/repl/envelope.js";

const baseEnv = { lua: "Lua 5.5", rep: "lua5.5 -i", polyrepl: "0.1.0" };

describe("[DUMP] shared-merge segment (RF-XLANG-04)", () => {
  it("RF-XLANG-04: absent shared segment keeps the legacy dump body byte-identical", () => {
    const env = buildEnvelope({
      env: baseEnv,
      stateKeys: ["a"],
      agentVersion: 1,
      input: "x",
      output: "",
      dump: { ok: true, path: "/p/agent_state.lua", bytes: 10, keyCount: 2 },
    });
    expect(env).toContain("```text\npath=/p/agent_state.lua bytes=10 keys=2\n```");
  });

  it("RF-XLANG-04: successful merge appends the canonical path and key count", () => {
    const env = buildEnvelope({
      env: baseEnv,
      stateKeys: ["a"],
      agentVersion: 1,
      input: "x",
      output: "",
      dump: {
        ok: true,
        path: "/p/agent_state.sh",
        bytes: 10,
        keyCount: 2,
        shared: { path: "/p/agent_state.json", keys: 5 },
      },
    });
    expect(env).toContain(
      "```text\npath=/p/agent_state.sh bytes=10 keys=2 shared=/p/agent_state.json keys=5\n```",
    );
  });

  it("RF-XLANG-04: a failed merge renders shared=ERROR <reason> next to the native dump", () => {
    const env = buildEnvelope({
      env: baseEnv,
      stateKeys: ["a"],
      agentVersion: 1,
      input: "x",
      output: "",
      dump: {
        ok: true,
        path: "/p/agent_state.sh",
        bytes: 10,
        keyCount: 2,
        shared: { path: "/p/agent_state.json", error: "timed out waiting for AGENT_STATE lock" },
      },
    });
    expect(env).toContain("shared=ERROR timed out waiting for AGENT_STATE lock");
  });
});
