// RF-CC-PANEL-01..05: the Claude Code `/polyrepl` menu is the SAME panel model pi draws
// (buildPolyreplPanelModel + createPolyreplPanelController), served over the control socket.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createClaudeHost, type ClaudeHost } from "../../../src/claude/host.js";
import { recallLanguage, rememberLanguage } from "../../../src/tools/polyrepl.js";
import { recallLearningActive, rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { rmrf } from "../../helpers/tmpdir.js";

const roots: string[] = [];
let root = "";
let host: ClaudeHost;

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-cc-panel-"));
  roots.push(root);
  rememberLearningActive(false, root);
  rememberLanguage("js", root);
  host = await createClaudeHost({ projectRoot: root, env: { LUAREPL_RLM: "0", CLAUDE_CODE_SESSION_ID: "sess-p" } });
});
afterAll(() => {
  for (const r of roots) rmrf(r);
});

describe("RF-CC-PANEL: control-socket panel for the Claude Code menu", () => {
  it("RF-CC-PANEL-01: panel() returns the four pi pages built from LIVE project state", async () => {
    const m = await host.panel();
    expect(m.pages.map((p) => p.id)).toEqual(["status", "commands", "toggles", "settings"]);
    expect(m.repl).toBe("js");
    expect(JSON.parse(JSON.stringify(m))).toEqual(m);
  });

  it("RF-CC-PANEL-02: activating toggle.learning flips the persisted flag and the returned model shows it", async () => {
    const row = (m: Awaited<ReturnType<ClaudeHost["panel"]>>) =>
      m.pages.flatMap((p) => p.rows).find((r) => r.id === "toggle.learning")!;
    expect(row(await host.panel()).on).toBe(false);
    const after = await host.panel("toggle.learning", 0);
    expect(recallLearningActive(root)).toBe(true);
    expect(row(after).on).toBe(true);
  });

  it("RF-CC-PANEL-03: stepping toggle.repl persists a DIFFERENT backend that both hosts read", async () => {
    const m = await host.panel("toggle.repl", 1);
    expect(recallLanguage(root)).not.toBe("js");
    expect(m.repl).toBe(recallLanguage(root));
  });

  it.each([["toggle.repl", 2], ["toggle.repl", 0.5], ["toggle.repl", Number.NaN]])(
    "RF-CC-PANEL-04: a delta outside {-1,0,1} (%s, %s) is refused and changes nothing",
    async (id, delta) => {
      await expect(host.panel(id, delta)).rejects.toThrow(/delta/);
      expect(recallLanguage(root)).toBe("js");
    },
  );

  it.each(["", "toggle.unknown", "../../etc", "x".repeat(200)])(
    "RF-CC-PANEL-05: an unknown row id (%j) is refused and changes nothing",
    async (id) => {
      await expect(host.panel(id, 0)).rejects.toThrow(/row/);
      expect(recallLanguage(root)).toBe("js");
      expect(recallLearningActive(root)).toBe(false);
    },
  );
});
