// tests/unit/mcp-cli-kill-switch.test.ts
//
// RF-NMCP-013: `POLYREPL_MCP=0` disables the whole native layer. The one-shot
// CLI is the surface used by shell/Julia/Lisp, so it MUST fail fast with a
// structured payload (exit 0, never abort the calling script — RF-NMCP-019d).
//
// Real subprocess: the CLI is executed exactly as the shims execute it.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CLI = path.resolve(import.meta.dirname, "..", "..", "src", "mcp", "cli.ts");

let root = "";

function runCli(args: string[], extraEnv: Record<string, string> = {}): { status: number | null; out: string } {
  const result = spawnSync("bun", [CLI, ...args], {
    cwd: root,
    env: { ...process.env, HOME: root, ...extraEnv },
    encoding: "utf8",
    timeout: 30_000,
  });
  return { status: result.status, out: result.stdout ?? "" };
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-cli-kill-"));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("RF-NMCP-013: the CLI honors the kill switch", () => {
  it("RF-NMCP-013: every operation returns a structured disabled payload and exit 0", () => {
    const ops: string[][] = [
      ["servers"],
      ["tools", "fake"],
      ["call", "fake", "echo", "{}"],
    ];
    for (const op of ops) {
      const { status, out } = runCli(op, { POLYREPL_MCP: "0" });
      expect(status, op.join(" ")).toBe(0);
      const payload = JSON.parse(out.trim()) as { ok: boolean; error?: string; error_class?: string };
      expect(payload.ok).toBe(false);
      expect(payload.error_class).toBe("disabled");
      expect(payload.error).toMatch(/POLYREPL_MCP=0/);
    }
  });

  it("RF-NMCP-013: without the switch the CLI keeps its normal behavior", () => {
    const { status, out } = runCli(["servers"], { POLYREPL_MCP: "1" });
    expect(status).toBe(0);
    const payload = JSON.parse(out.trim()) as { ok: boolean; servers?: unknown[] };
    expect(payload.ok).toBe(true);
    expect(Array.isArray(payload.servers)).toBe(true);
  });
});
