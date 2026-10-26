// tests/integration/shellrepl-shared-state.test.ts
// RF-XLANG-02 (tool parity): a `shellrepl` tool call must publish AGENT_STATE
// keys to the canonical cross-REPL map so the other backends see them.
import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resetShellSessionsForTests, shellreplTool } from "../../src/tools/shellrepl.js";

const dirs: string[] = [];
function makeRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "shrepl-shared-tool-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  resetShellSessionsForTests();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs.length = 0;
});

describe("shellreplTool — canonical shared state parity (RF-XLANG-02)", () => {
  it("RF-XLANG-02: a tool call publishes its AGENT_STATE key to agent_state.json", async () => {
    const root = makeRoot();
    const result = await shellreplTool.execute(
      "shared-1",
      { code: 'AGENT_STATE[tool_published]="from-tool"' },
      undefined,
      undefined,
      { cwd: root },
    );
    expect(result.details.ok, JSON.stringify(result.details)).toBe(true);
    const sharedPath = join(root, ".agent", "snapshots", "agent_state.json");
    expect(existsSync(sharedPath)).toBe(true);
    const shared = JSON.parse(readFileSync(sharedPath, "utf8")) as Record<string, unknown>;
    expect(shared.tool_published).toBe("from-tool");
  }, 30_000);

  it("RF-XLANG-02: a key pre-seeded by another backend is visible inside the tool turn", async () => {
    const root = makeRoot();
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(join(root, ".agent", "snapshots"), { recursive: true });
    writeFileSync(
      join(root, ".agent", "snapshots", "agent_state.json"),
      JSON.stringify({ seeded_by_lua: "lua-value" }),
    );
    const result = await shellreplTool.execute(
      "shared-2",
      { code: 'echo seen=${AGENT_STATE[seeded_by_lua]}' },
      undefined,
      undefined,
      { cwd: root },
    );
    const text = result.content.find((c) => c.type === "text")?.text ?? "";
    expect(text).toContain("seen=lua-value");
  }, 30_000);

  it("RF-XLANG-04: the canonical merge is reported in details (the [DUMP] section is retired)", async () => {
    const root = makeRoot();
    const result = await shellreplTool.execute(
      "shared-3",
      { code: "AGENT_STATE[dump_reports_merge]=1" },
      undefined,
      undefined,
      { cwd: root },
    );
    const text = result.content.find((c) => c.type === "text")?.text ?? "";
    // RF-UX-NODUMP: the envelope no longer carries the shared-merge segment.
    expect(text).not.toMatch(/shared=\S*agent_state\.json keys=\d+/);
    expect(result.details.sharedState).toMatchObject({
      path: join(root, ".agent", "snapshots", "agent_state.json"),
    });
  }, 30_000);

  it("RF-XLANG-04: a blocked merge degrades visibly in details without breaking the turn", async () => {
    const root = makeRoot();
    // A fresh lock held by another writer forces the bounded wait to expire.
    const lock = join(root, ".agent", "snapshots", "agent_state.json.lock");
    mkdirSync(lock, { recursive: true, mode: 0o700 });
    const result = await shellreplTool.execute(
      "shared-4",
      { code: "AGENT_STATE[degraded_but_alive]=1; echo turn-ok" },
      undefined,
      undefined,
      { cwd: root },
    );
    const text = result.content.find((c) => c.type === "text")?.text ?? "";
    expect(text).toContain("turn-ok");
    // RF-UX-NODUMP: the ERROR segment lived in the retired [DUMP] body; the
    // degradation is now observable through details only.
    expect(text).not.toMatch(/shared=ERROR/i);
    expect((result.details.sharedState as { error?: string }).error).toMatch(/lock/i);
    const events = readFileSync(join(root, ".agent", "events.log"), "utf8");
    expect(events).toContain("shell_shared_state_merge_failed");
  }, 30_000);
});
