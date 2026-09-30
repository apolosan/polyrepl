// Phase 4 (RF-795): jsreplTool emits the full [ENV]..[END] envelope — the same
// contract as pyrepl (learning-gated sections, telemetry, journal, renderResult
// with the ## [JSREPL] collapsed preview). Backward-compatible with the
// existing jsrepl-tool.test.ts assertions (output text still contains the
// user-visible output; error turns keep details.status === "error").
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { jsreplTool, killAllJsReplForTests } from "../../src/tools/jsrepl.js";

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "jsrepl-envelope-"));
});
afterEach(() => {
  killAllJsReplForTests();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

interface ToolResult {
  content: Array<{ type: "text"; text: string }>;
  details: Record<string, unknown>;
}
const textOf = (r: ToolResult): string => r.content.map((c) => c.text).join("\n");

async function run(code: string, timeoutMs?: number): Promise<ToolResult> {
  const params = timeoutMs === undefined ? { code } : { code, timeout_ms: timeoutMs };
  return (await jsreplTool.execute("jsrepl-env", params, undefined, undefined, {
    cwd: tmpDir,
  })) as ToolResult;
}

describe("Phase 4: jsreplTool envelope contract (RF-795)", () => {
  it("ok turn renders the full [ENV]..[END] envelope with the JS env line", async () => {
    const r = await run('console.log("hello-js-envelope")');
    const text = textOf(r);
    expect(text).toContain("[ENV]");
    expect(text).toContain("lang=js node=");
    expect(text).toContain("[INPUT]");
    expect(text).toContain("```javascript");
    expect(text).toContain("console.log(\"hello-js-envelope\")");
    expect(text).toContain("[OUTPUT]");
    expect(text).toContain("hello-js-envelope");
    expect(text).toContain("[STATE]");
    expect(text).toContain("AGENT_VERSION=");
    expect(text).toContain("[END]");
    expect(r.details.envelope).toBeTypeOf("string");
    expect(r.details.status).toBe("ok");
    expect(r.details.polyreplLanguage).toBe("js");
  });

  it("last-expression value lands inside [OUTPUT] (print-gating parity)", async () => {
    const r = await run("6 * 7");
    const text = textOf(r);
    expect(text).toContain("[OUTPUT]");
    expect(text).toContain("42");
  });

  it("error turn keeps the non-throwing contract and still renders the envelope", async () => {
    const r = await run("while (true) {}", 700);
    expect(r.details.status).toBe("error");
    const text = textOf(r);
    expect(text).toContain("[ENV]");
    expect(text).toContain("[END]");
    expect(text).toMatch(/timed out/);
  });

  it("oversized output truncates the envelope at the shared cap (RF-777)", async () => {
    const r = await run('console.log("a".repeat(70000))');
    expect(r.details.truncated).toBe(true);
    const full = path.join(tmpDir, ".agent", "last-full-output.log");
    expect(fs.existsSync(full)).toBe(true);
    expect(textOf(r).length).toBeLessThan(70000);
  });
});
