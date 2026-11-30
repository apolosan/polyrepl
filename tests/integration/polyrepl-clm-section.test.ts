// RF-CLM-IDX-06: through the real polyrepl tool (the same execute() serves pi and the Claude Code plugin host),
// CLM on shows [CLM] with the session's current index (500-byte cap); CLM off shows none. Real JS backend.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { polyreplTool, rememberLanguage } from "../../src/tools/polyrepl.js";
import { killAllJsReplForTests } from "../../src/tools/jsrepl.js";
import { useReplScriptMode } from "../helpers/repl-script-mode.js";
import { rememberClmActive } from "../../src/clm/clm-flag.js";
import { _resetClmSessionForTests, _setClmSnapshotForTests, clmSessionId } from "../../src/clm/live-context-tool.js";
import { renderContextDocument } from "../../src/clm/context-document.js";
import type { LiveContextMessage } from "../../src/clm/types.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-clm-idx-"));
const ctx = { cwd: root } as never;
afterAll(() => { killAllJsReplForTests(); _resetClmSessionForTests(clmSessionId(ctx)); fs.rmSync(root, { recursive: true, force: true }); });
const section = (text: string) => /## \[CLM\]\n```text\n([\s\S]*?)\n```\n\n## \[(?:END|FIM)\]/.exec(text)?.[1];
const msgs = (n: number) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "b" + i }) as LiveContextMessage);
const run = async (id: string) => {
  const r = await polyreplTool.execute(id, { code: "console.log('ok')", timeout_ms: 60_000 }, undefined, undefined, ctx);
  return r.content.find((c) => c.type === "text")?.text ?? "";
};
// @slow: real Node bridge.
describe("RF-CLM-IDX-06 [CLM] in the live envelope", () => {
  it("RF-CLM-IDX-06: on -> index before [END], capped with '...'; off -> no [CLM]", async () => {
    useReplScriptMode(root);
    rememberLanguage("js", root);
    rememberClmActive("on", root);
    _setClmSnapshotForTests(clmSessionId(ctx), renderContextDocument(msgs(3), { revision: 1, documentSeed: "t" }));
    expect(section(await run("clm-1"))).toBe("[0] user (b-0-user, protected)\n[1] assistant (b-1-assistant)\n[2] user (b-2-user, protected)");
    _setClmSnapshotForTests(clmSessionId(ctx), renderContextDocument(msgs(40), { revision: 2, documentSeed: "t" }));
    const big = section(await run("clm-2"))!;
    expect(big.endsWith("...")).toBe(true);
    expect(Buffer.byteLength(big.slice(0, -3), "utf8")).toBe(500);
    rememberClmActive("off", root);
    expect(await run("clm-3")).not.toContain("## [CLM]");
  }, 180_000);
});
