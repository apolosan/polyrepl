// tests/integration/polyrepl-memory-section.test.ts
// RF-MEM-06/08 end-to-end through the consolidated polyrepl tool: with no
// sub-LLM the fallback curator still names the turn's memory from the ACTIVE
// goal, stores it in the shared AGENT_STATE and shows [MEMORY] before [GOAL]
// and [END]. Real JS backend.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { polyreplTool, rememberLanguage } from "../../src/tools/polyrepl.js";
import { killAllJsReplForTests } from "../../src/tools/jsrepl.js";
import { useReplScriptMode } from "../helpers/repl-script-mode.js";
import { rememberGoal } from "../../src/repl/goal-store.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-memory-section-"));
afterAll(() => { killAllJsReplForTests(); fs.rmSync(root, { recursive: true, force: true }); });

// @slow: real Node bridge.
describe("RF-MEM-06/08: polyrepl shows and stores the curated memory", () => {
  it("RF-MEM-06: [MEMORY] precedes [GOAL] precedes [END]; the memory is in agent_state.json", async () => {
    useReplScriptMode(root);
    rememberLanguage("js", root);
    rememberGoal({ active: true, text: "Refactor envelope parser accents", origin: "explicit", criteria: ["tests pass"], status: "active", createdAt: "t", turnId: "t1" }, root);
    const r = await polyreplTool.execute("mem-1", { code: "console.log('parsed ok')", timeout_ms: 60_000 }, undefined, undefined, { cwd: root } as never);
    const text = r.content.find((c) => c.type === "text")?.text ?? "";
    const order = ["## [OUTPUT]", "## [MEMORY]", "## [GOAL]", "## [END]"].map((h) => text.lastIndexOf(h));
    expect(order.every((i) => i >= 0), text.slice(-800)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const shared = JSON.parse(fs.readFileSync(path.join(root, ".agent", "snapshots", "agent_state.json"), "utf8")) as Record<string, { __memory__?: boolean }>;
    expect(Object.values(shared).some((v) => v && v.__memory__ === true)).toBe(true);
  }, 120_000);
});

// @slow: real Node bridge.
describe("RF-MEM-11: polyrepl answers an explicit memory_query on any turn", () => {
  it("RF-MEM-11: memory_query puts the question and the matching stored memory in [MEMORY]", async () => {
    const r = await polyreplTool.execute(
      "mem-q-1",
      { code: "console.log('noop')", memory_query: "What do we know about the envelope parser accents?", timeout_ms: 60_000 } as never,
      undefined, undefined, { cwd: root } as never,
    );
    const text = r.content.find((c) => c.type === "text")?.text ?? "";
    const mem = text.slice(text.lastIndexOf("## [MEMORY]"), text.lastIndexOf("## [END]"));
    expect(mem).toContain("query: What do we know about the envelope parser accents?");
    expect(mem).toMatch(/^- [a-z0-9_]+: /m);
  }, 120_000);
});
