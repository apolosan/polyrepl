// tests/integration/agent-state-transparent.test.ts
// RF-XLANG-05: AGENT_STATE is ONE transparent space shared by all six REPLs.
// An UPDATE made by any REPL is the value every other warm REPL sees on its
// next turn (fill-only-missing kept stale local copies). Real interpreters.
import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { luareplTool, resetSessionsForTests as resetLua } from "../../src/tools/luarepl.js";
import { pyreplTool, resetSessionsForTests as resetPy } from "../../src/tools/pyrepl.js";
import { jsreplTool, killAllJsReplForTests } from "../../src/tools/jsrepl.js";
import { shellreplTool, resetShellSessionsForTests } from "../../src/tools/shellrepl.js";
import { juliaReplTool } from "../../src/tools/juliaRepl.js";
import { sbclReplTool } from "../../src/tools/sbclRepl.js";
import { resetJuliaSessionsForTests } from "../../src/repl/julia-session.js";
import { resetSbclSessionsForTests } from "../../src/repl/sbcl-session.js";

type Tool = { execute: (...a: any[]) => Promise<{ content: Array<{ type: string; text?: string }> }> };
const LANGS: Array<{ name: string; tool: Tool; write: (v: string) => string; read: string }> = [
  { name: "lua", tool: luareplTool as Tool, write: (v) => `AGENT_STATE.ring = "${v}"`, read: `print("seen=" .. tostring(AGENT_STATE.ring))` },
  { name: "python", tool: pyreplTool as Tool, write: (v) => `AGENT_STATE["ring"] = "${v}"`, read: `print("seen=" + str(AGENT_STATE.get("ring")))` },
  { name: "js", tool: jsreplTool as Tool, write: (v) => `AGENT_STATE.ring = "${v}"`, read: `console.log("seen=" + AGENT_STATE.ring)` },
  { name: "shell", tool: shellreplTool as Tool, write: (v) => `AGENT_STATE[ring]=${v}`, read: `echo "seen=\${AGENT_STATE[ring]}"` },
  { name: "julia", tool: juliaReplTool as Tool, write: (v) => `AGENT_STATE["ring"] = "${v}"`, read: `string("seen=", get(AGENT_STATE, "ring", "none"))` },
  { name: "lisp", tool: sbclReplTool as Tool, write: (v) => `(setf (gethash "ring" *agent-state*) "${v}")`, read: `(format nil "seen=~a" (gethash "ring" *agent-state*))` },
];

const root = mkdtempSync(join(tmpdir(), "polyrepl-transparent-"));
let n = 0;
const run = async (l: (typeof LANGS)[number], code: string) =>
  ((await l.tool.execute(`t-${n++}`, { code }, undefined, undefined, { cwd: root })).content.find((c) => c.type === "text")?.text ?? "");

afterAll(async () => {
  await resetLua(); await resetPy(); killAllJsReplForTests(); resetShellSessionsForTests();
  resetJuliaSessionsForTests(); resetSbclSessionsForTests();
  rmSync(root, { recursive: true, force: true });
});

// @slow: six real interpreters stay warm for the whole ring.
describe("RF-XLANG-05: one transparent AGENT_STATE across all REPLs", () => {
  it("RF-XLANG-05: every warm REPL sees the LATEST value written by any other REPL", async () => {
    // Round 1: every REPL owns a local copy of the key (the stale-copy trap).
    for (const l of LANGS) await run(l, l.write(`${l.name}_r1`));
    // Round 2: each REPL must read the previous writer's value, then overwrite it.
    let last = `${LANGS[LANGS.length - 1]!.name}_r1`;
    for (const l of LANGS) {
      expect(await run(l, l.read), `${l.name} must see ${last}`).toContain(`seen=${last}`);
      await run(l, l.write(`${l.name}_r2`));
      last = `${l.name}_r2`;
    }
  }, 900_000);
});
