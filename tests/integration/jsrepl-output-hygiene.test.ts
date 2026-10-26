// RF-POLY-02 (JS surface) + RNF-26: the JSREPL envelope carries no [DUMP] section
// and no protocol frame inside [OUTPUT].
//
// Reported defects: (1) a stale `<<JSREPL:<nonce>:OK:>>` frame rendered as the
// first line of [OUTPUT]; (2) the JS envelope still rendered the [DUMP] section,
// which RF-POLY-02 already removed from the envelope contract.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { jsreplTool, killAllJsReplForTests } from "../../src/tools/jsrepl.js";

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "jsrepl-hygiene-"));
});
afterEach(() => {
  killAllJsReplForTests();
  fs.rmSync(root, { recursive: true, force: true });
});

interface ToolResult {
  content: Array<{ type: "text"; text: string }>;
  details: Record<string, unknown>;
}
const textOf = (r: ToolResult): string => r.content.map((c) => c.text).join("\n");
/** Locale-tolerant OUTPUT body extraction (pt-br renders [SAÍDA]). */
const outputBody = (text: string): string | undefined =>
  text.match(/## \[(?:OUTPUT|SAÍDA)\]\n\x60\x60\x60text\n([\s\S]*?)\n\x60\x60\x60/)?.[1];

async function run(code: string): Promise<ToolResult> {
  return (await jsreplTool.execute("jsrepl-hygiene", { code }, undefined, undefined, {
    cwd: root,
  })) as ToolResult;
}

describe("jsrepl envelope hygiene (RF-POLY-02 JS surface, RNF-26)", () => {
  // @slow: real Node bridge subprocess
  it("RNF-26: consecutive turns render ONLY the user output in [OUTPUT]", async () => {
    expect(outputBody(textOf(await run("console.log('A')")))).toBe("A");
    expect(outputBody(textOf(await run("console.log('B')")))).toBe("B");
    const third = await run("console.log('C')");
    expect(outputBody(textOf(third))).toBe("C");
    expect(textOf(third)).not.toContain("<<JSREPL");
    expect(String(third.details.envelope)).not.toContain("<<JSREPL");
  }, 60_000);

  it("RNF-26: an error turn carries no protocol frame either", async () => {
    await run("console.log('warm')");
    const res = await run("throw new Error('boom')");
    expect(res.details.status).toBe("error");
    expect(textOf(res)).not.toContain("<<JSREPL");
  }, 60_000);

  // RF-CONF-01 (amends RF-POLY-02-JS, user instruction 2026-10-21: every REPL renders the same
  // sections). RF-UX-NODUMP (explicit user instruction 2026-10-25): the [DUMP] section is retired
  // on ok AND error turns alike. The localized [DUMP][ERROR]/[DUMP][ERRO] marker that buildToolText
  // prepends to a failed turn inside [OUTPUT] is a DIFFERENT convention (RF-DUMP-ERROR-LOCALE) and
  // stays.
  it("RF-CONF-01 (JS surface): the [DUMP] section is rendered on neither ok nor error turns", async () => {
    const ok = await run("console.log('dump here')");
    expect(textOf(ok)).not.toContain("## [DUMP]");
    expect(textOf(ok)).toContain("[END]");
    const err = await run("throw new Error('boom-2')");
    expect(textOf(err)).not.toContain("## [DUMP]");
  }, 60_000);

  it("RF-POLY-02 (JS surface): the snapshot dump stays journaled outside the envelope", async () => {
    const res = await run("console.log('journal me')");
    expect(res.details.status).toBe("ok");
    const log = fs.readFileSync(path.join(root, ".agent", "events.log"), "utf8");
    expect(log).toContain(String.raw`"event":"turn"`);
    expect(log).toContain(String.raw`"dumpOk":true`);
  }, 60_000);
});
