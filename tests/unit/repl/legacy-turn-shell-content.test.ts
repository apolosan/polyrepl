// RF-SEAM-12 — Stage 3 of 5_STAGE_PLAN: the Stage 1 goldens pin the ENVELOPE only. The model also
// reads content[0].text (a failed turn appends an error trailer) and the host reads `details`.
// Both are captured here from the UNMODIFIED shellrepl, so the migration cannot change them silently.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { GOLDEN_DIR, normalize } from "../../helpers/legacy-turn-golden.js";

const S = vi.hoisted(() => ({ learner: "none", mode: "ok" as "ok" | "error" | "degraded" | "infra" }));
vi.mock("../../../src/mcp/runtime.js", () => ({
  mcpSectionForTurn: () => undefined,
  isMcpEnabled: () => false,
  getMcpManager: () => ({}),
}));
vi.mock("../../../src/repl/learner-pipeline.js", async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  runLearnerPipeline: async (a: Record<string, unknown>) => { S.learner = JSON.stringify({ language: a.language, code: a.code, ok: a.ok, error: a.error, rawOutput: a.rawOutput, returns: a.returns, stateKeys: a.stateKeys, prevStateKeys: a.prevStateKeys, dumpOk: a.dumpOk, actionKind: a.actionKind }); return {
    turnOutput: "<LEARNER-OUTPUT>",
    learningSections: { learning: undefined, situation: undefined, recommendedActions: undefined },
    contextSection: undefined, reflection: undefined, contextGeneral: undefined,
    situationFresh: undefined, learningActive: false, learnerPython: {},
  }; },
  recordLearnerTurn: async () => undefined,
}));
vi.mock("../../../src/repl/backend-shell.js", async (importActual) => {
  class FakeShellBackend {
    async discover() { return { bin: "bash", version: "5.2.0" }; }
  }
  return { ...(await importActual<Record<string, unknown>>()), ShellBackend: FakeShellBackend };
});
vi.mock("../../../src/repl/shell-session-registry.js", async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  getShellSession: async () => {
    if (S.mode === "infra") throw new Error("bash not found");
    return {
      async execute() {
        if (S.mode === "ok") return { ok: true, output: "42", stderr: "", exitCode: 0, keys: ["alpha"] };
        if (S.mode === "degraded") {
          return { ok: true, output: "bash: nope: command not found", stderr: "", exitCode: 127, keys: [] };
        }
        return { ok: false, output: "", stderr: "err-line", exitCode: 1, keys: [], error: "boom-xyz" };
      },
      kill() {},
    };
  },
  resetShellSessionsForTests: () => undefined,
}));

const { shellreplTool } = await import("../../../src/tools/shellrepl.js");
const { setHelpersSectionVisible } = await import("../../../src/repl/helpers-gate.js");

let root = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "legacy-golden-shell-content-"));
  setHelpersSectionVisible(false);
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** content text + details WITHOUT the volatile fields (timings, the envelope already pinned elsewhere). */
async function contentAndDetails(): Promise<string> {
  const r = await (shellreplTool.execute as unknown as (...a: unknown[]) => Promise<{
    content: Array<{ text: string }>;
    details: Record<string, unknown>;
  }>).call(shellreplTool, "id", { code: "echo 42" }, undefined, undefined, { cwd: root });
  const { envelope: _e, durationMs: _d, ...rest } = r.details;
  return normalize(`${r.content[0]!.text}\n--DETAILS--\n${JSON.stringify(rest, Object.keys(rest).sort())}`, root);
}

function expectGoldenText(name: string, actual: string): string {
  const file = join(GOLDEN_DIR, `${name}.txt`);
  if (process.env.UPDATE_GOLDEN === "1") {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(file, actual, "utf8");
  }
  if (!existsSync(file)) throw new Error(`missing golden ${name}.txt — capture with UPDATE_GOLDEN=1 on the unmodified source`);
  return readFileSync(file, "utf8");
}

describe("RF-SEAM-12: shellrepl model-facing text and details are pinned before the migration", () => {
  for (const mode of ["ok", "error", "degraded", "infra"] as const) {
    it(`RF-SEAM-12: shell ${mode} content text and details match their golden`, async () => {
      S.mode = mode;
      const actual = await contentAndDetails();
      expect(actual).toBe(expectGoldenText(`shell-content-${mode}`, actual));
    }, 30_000);
  }

  it("RF-SEAM-12: a failed script appends the error trailer behind the envelope (the model reads it)", async () => {
    S.mode = "error";
    expect(await contentAndDetails()).toContain("boom-xyz");
  }, 30_000);

  it("RF-SEAM-12: a degraded turn is flagged in details", async () => {
    S.mode = "degraded";
    expect(await contentAndDetails()).toContain('"degraded":true');
  }, 30_000);
});
