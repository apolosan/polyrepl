// tests/integration/goal-command.test.ts
// RF-3219/RF-3220/RNF-3207 — /polyrepl goal is routed through the real command registry.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rmrf } from "../helpers/tmpdir.js";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { recallGoal } from "../../src/repl/goal-store.js";

let root = "";
let command: { handler: (args: string | undefined, ctx: unknown) => Promise<void> } | undefined;
let notices: string[] = [];
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-goal-cmd-"));
  notices = [];
  const api = {
    registerCommand: (_name: string, def: typeof command) => { command = def; },
    getAllTools: () => [],
    getActiveTools: () => [],
    setActiveTools: () => {},
  };
  registerPolyreplCommand(api as never);
});
afterEach(() => rmrf(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 }));

function ctx() {
  return { cwd: root, ui: { notify: (m: string) => notices.push(m) }, getAllTools: () => [], getActiveTools: () => [], setActiveTools: () => {} };
}

describe("RF-3219: the goal subdomain reaches the command handler", () => {
  it("RF-3219: /polyrepl goal <TEXT> persists an ACTIVE goal", async () => {
    await command!.handler("goal fix the parser", ctx());
    expect(recallGoal(root)?.text).toBe("fix the parser");
    expect(notices.join("\n")).toContain("polyrepl goal");
  });
  it("RF-3219: /polyrepl goal clear releases the slot", async () => {
    await command!.handler("goal fix it", ctx());
    await command!.handler("goal clear", ctx());
    expect(recallGoal(root)).toBeNull();
    expect(notices.join("\n")).toContain("cleared");
  });
  it("RF-3219: bare goal reports status without changing state", async () => {
    await command!.handler("goal", ctx());
    expect(recallGoal(root)).toBeNull();
    expect(notices.join("\n")).toContain("polyrepl goal");
  });
});
