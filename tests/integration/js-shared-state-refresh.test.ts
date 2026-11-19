// tests/integration/js-shared-state-refresh.test.ts
// RF-XLANG-03: pooled (long-lived) sessions must see AGENT_STATE keys that
// another REPL wrote AFTER the session booted. JS is pooled
// (src/tools/jsrepl.ts), and before this fix it only read the canonical map
// during start(); a mid-session key was invisible until respawn. Real Node
// bridge, no mocks. TDD: authored before the refresh implementation.
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { jsreplTool, killAllJsReplForTests } from "../../src/tools/jsrepl.js";
import { mergeSharedStateJson } from "../../src/shell/bridge.mjs";

const dirs: string[] = [];
function makeRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "jsrepl-shared-refresh-"));
  dirs.push(dir);
  return dir;
}
function sharedPath(root: string): string {
  return join(root, ".agent", "snapshots", "agent_state.json");
}
function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content.find((c) => c.type === "text")?.text ?? "";
}

afterEach(() => {
  killAllJsReplForTests();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs.length = 0;
});

// @slow: real Node bridge subprocess.

describe("JSREPL pooled-session shared-state refresh (RF-XLANG-03)", () => {
  it("RF-XLANG-03: a key written by another REPL mid-session is visible on the next turn", async () => {
    const root = makeRoot();
    const first = await jsreplTool.execute(
      "js-1",
      { code: "globalThis.AGENT_STATE.local_js = 'local-value'" },
      undefined,
      undefined,
      { cwd: root },
    );
    expect(textOf(first)).toContain("local-value");
    // Another REPL writes while the JS session stays warm.
    mergeSharedStateJson(sharedPath(root), { external_mid_key: "from-other-repl" });
    const second = await jsreplTool.execute(
      "js-2",
      { code: "console.log('seen=' + AGENT_STATE.external_mid_key)" },
      undefined,
      undefined,
      { cwd: root },
    );
    expect(textOf(second)).toContain("seen=from-other-repl");
  }, 60_000);

  it("RF-XLANG-05 (amends RF-XLANG-03): a newer shared value overwrites the session's stale copy", async () => {
    const root = makeRoot();
    await jsreplTool.execute(
      "js-3",
      { code: "globalThis.AGENT_STATE.owned_key = 'mine'" },
      undefined,
      undefined,
      { cwd: root },
    );
    mergeSharedStateJson(sharedPath(root), { owned_key: "HOSTILE", fresh_key: "fresh" });
    const result = await jsreplTool.execute(
      "js-4",
      { code: "console.log('owned=' + AGENT_STATE.owned_key + ' fresh=' + AGENT_STATE.fresh_key)" },
      undefined,
      undefined,
      { cwd: root },
    );
    expect(textOf(result)).toContain("owned=HOSTILE");
    expect(textOf(result)).toContain("fresh=fresh");
  }, 60_000);

  it("RF-XLANG-03: a corrupt shared map never breaks the JS turn", async () => {
    const root = makeRoot();
    await jsreplTool.execute("js-5", { code: "globalThis.AGENT_STATE.alive = true" }, undefined, undefined, {
      cwd: root,
    });
    const { writeFileSync } = await import("node:fs");
    writeFileSync(sharedPath(root), '{ "corrupt": ');
    const result = await jsreplTool.execute(
      "js-6",
      { code: "console.log('still=' + AGENT_STATE.alive)" },
      undefined,
      undefined,
      { cwd: root },
    );
    expect(textOf(result)).toContain("still=true");
  }, 60_000);
});
