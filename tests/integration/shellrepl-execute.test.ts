// tests/integration/shellrepl-execute.test.ts
// RF-SH-023/025/027 + envelope parity: the `shellrepl` tool really executes the
// snippet in a persistent bash process (no stub), renders the canonical
// [SHREPL] envelope, persists AGENT_STATE across calls and honors the one-shot
// [HELPERS] gate.
import { afterEach, describe, expect, it } from "vitest";
import { rmrf } from "../helpers/tmpdir.js";
import { mkdtempSync, existsSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { shellreplTool, resetShellSessionsForTests, shellStatePath } from "../../src/tools/shellrepl.js";
import { rememberUnsafeConfirm } from "../../src/repl/unsafe-confirm.js";
import { buildCollapsedPreview } from "../../src/repl/envelope.js";
import { resetHelpersGateForTests } from "../../src/repl/helpers-gate.js";

const dirs: string[] = [];
function makeRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "shrepl-tool-"));
  dirs.push(dir);
  return dir;
}
function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content.find((c) => c.type === "text")?.text ?? "";
}

afterEach(() => {
  resetShellSessionsForTests();
  resetHelpersGateForTests();
  for (const d of dirs) rmrf(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  dirs.length = 0;
});

describe("shellreplTool execute (RF-SH-027 smoke)", () => {
  it("RF-SH-027a: executes a real snippet and returns the canonical envelope", async () => {
    const root = makeRoot();
    const result = await shellreplTool.execute(
      "call-1",
      { code: "echo SMOKE_SHREPL_OK; pwd" },
      undefined,
      undefined,
      { cwd: root },
    );
    const text = textOf(result);
    expect(text).toContain("SMOKE_SHREPL_OK");
    expect(text).toContain(root);
    expect(text).toContain("lang=shell");
    expect(text).toContain("## [INPUT]");
    expect(text).toContain("## [OUTPUT]");
    expect(result.details.ok).toBe(true);
    expect(result.details.backend).toBe("shell");
  });

  it("RF-SH-027b: parity — the collapsed preview renders ## [SHREPL]", async () => {
    const root = makeRoot();
    const result = await shellreplTool.execute("call-2", { code: "echo x" }, undefined, undefined, { cwd: root });
    const envelope = String(result.details.envelope ?? "");
    expect(buildCollapsedPreview(envelope, "shell")).toContain("## [SHREPL]");
  });

  it("RF-SH-010b: AGENT_STATE persists across two tool calls in the same project", async () => {
    const root = makeRoot();
    await shellreplTool.execute(
      "call-3",
      { code: "AGENT_STATE[smoke]=kept" },
      undefined,
      undefined,
      { cwd: root },
    );
    const second = await shellreplTool.execute(
      "call-4",
      { code: "echo state=${AGENT_STATE[smoke]}" },
      undefined,
      undefined,
      { cwd: root },
    );
    expect(textOf(second)).toContain("state=kept");
    expect(existsSync(shellStatePath(root))).toBe(true);
  });

  it("RF-HELPERS-ONCE parity: the [HELPERS] catalog appears on the first call only", async () => {
    const root = makeRoot();
    resetHelpersGateForTests();
    const first = await shellreplTool.execute("call-5", { code: "echo first" }, undefined, undefined, { cwd: root });
    const second = await shellreplTool.execute("call-6", { code: "echo second" }, undefined, undefined, { cwd: root });
    expect(textOf(first)).toContain("## [HELPERS]");
    expect(textOf(second)).not.toContain("## [HELPERS]");
  });

  it("RF-04 parity: output above the line budget truncates and lands in .agent/last-full-output.log", async () => {
    const root = makeRoot();
    const result = await shellreplTool.execute(
      "call-trunc",
      { code: "seq 1 2500" },
      undefined,
      undefined,
      { cwd: root },
    );
    expect(result.details.truncated).toBe(true);
    expect(typeof result.details.fullPath).toBe("string");
    expect(existsSync(join(root, ".agent", "last-full-output.log"))).toBe(true);
  });

  it("infrastructure failures still render an error envelope instead of throwing", async () => {
    const root = makeRoot();
    const notADir = join(root, "file-not-dir");
    writeFileSync(notADir, "x");
    const result = await shellreplTool.execute("call-err", { code: "echo x" }, undefined, undefined, { cwd: notADir });
    expect(result.details.ok).toBe(false);
    expect(textOf(result)).toContain("Shell session error");
  });

  it("RF-SH-026/027: learner parity — the envelope carries [CONTEXT]/[REFLECTION] and the journal records the shell turn", async () => {
    const root = makeRoot();
    const result = await shellreplTool.execute(
      "call-learn",
      { code: "echo learner-smoke" },
      undefined,
      undefined,
      { cwd: root },
    );
    const text = textOf(result);
    // No sub-LLM in the test host: the sections still render with graceful
    // degradation notices (same as Lua/Python/JS/Julia/SBCL).
    expect(text).toContain("## [CONTEXT]");
    expect(text).toContain("## [REFLECTION]");
    const journal = join(root, ".agent", "events.log");
    expect(existsSync(journal)).toBe(true);
    const lines = readFileSync(journal, "utf8").trim().split("\n");
    const events = lines.map((l) => JSON.parse(l) as { event?: string; language?: string });
    expect(events.some((e) => e.event === "shell_turn")).toBe(true);
    expect(events.some((e) => e.event === "turn" && e.language === "shell")).toBe(true);
  });

  it("RF-SH-026: a 'command not found' turn is reported as DEGRADED", async () => {
    const root = makeRoot();
    const result = await shellreplTool.execute(
      "call-degraded",
      { code: "definitely-not-a-command-xyz" },
      undefined,
      undefined,
      { cwd: root },
    );
    expect(result.details.degraded).toBe(true);
    expect(String(result.details.ok)).toBe("false");
    expect(textOf(result)).toContain("DEGRADED");
    expect(textOf(result)).toContain("command not found");
  });

  it("RF-SH-020f: unsafe_confirm=true unlocks a destructive snippet for the turn", async () => {
    const root = makeRoot();
    const victim = join(root, "victim-unsafe");
    await shellreplTool.execute("call-mk", { code: `mkdir -p ${victim} && touch ${victim}/gone` }, undefined, undefined, { cwd: root });
    const blocked = await shellreplTool.execute("call-rm1", { code: `rm -rf ${victim}` }, undefined, undefined, { cwd: root });
    expect(textOf(blocked)).toMatch(/safety gate/i);
    const allowed = await shellreplTool.execute(
      "call-rm2",
      { code: `rm -rf ${victim}`, unsafe_confirm: true },
      undefined,
      undefined,
      { cwd: root },
    );
    expect(String(allowed.details.ok)).toBe("true");
    expect(existsSync(victim)).toBe(false);
  });

  it("RF-SH-020g: the one-shot `/polyrepl unsafe` arming unlocks exactly one destructive turn", async () => {
    const root = makeRoot();
    const victim = join(root, "victim-oneshot");
    await shellreplTool.execute("call-mk2", { code: `mkdir -p ${victim}` }, undefined, undefined, { cwd: root });
    rememberUnsafeConfirm(root);
    const allowed = await shellreplTool.execute("call-rm3", { code: `rm -rf ${victim}` }, undefined, undefined, { cwd: root });
    expect(String(allowed.details.ok)).toBe("true");
    expect(existsSync(victim)).toBe(false);
    // The approval was consumed: a second destructive turn is blocked again.
    const blocked = await shellreplTool.execute("call-rm4", { code: `rm -rf ${root}` }, undefined, undefined, { cwd: root });
    expect(textOf(blocked)).toMatch(/safety gate/i);
  });

  it("RF-SH-020e: a blocked destructive snippet never reaches the project (tool path)", async () => {
    const root = makeRoot();
    const result = await shellreplTool.execute(
      "call-7",
      { code: `rm -rf ${root}` },
      undefined,
      undefined,
      { cwd: root },
    );
    expect(textOf(result)).toMatch(/safety gate/i);
    expect(existsSync(root)).toBe(true);
  });
});
