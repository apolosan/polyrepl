// tests/unit/repl/narrative-chain-wiring.test.ts
//
// RF-3119 (wiring): the PRODUCTION narrative query (no injected seam — the pi host registry) walks
// the automatic cheapest-first fallback chain. The session model fails permanently; the free model
// the pi agent also has configured writes the [REFLECTION] prose and the verdict, and the journal
// attributes the answer to it. Covers both construction sites: the pre-script stage A and the
// post-script pipeline (stage B).
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import {
  resetLearnerPipelineForTests,
  runLearnerPipeline,
  startPreScriptNarrative,
} from "../../../src/repl/learner-pipeline.js";
import { journalPathFor } from "../../../src/repl/journal.js";
import { rememberReflectionActive } from "../../../src/repl/reflection-flag.js";
import { resetNarrativeProfileForTests } from "../../../src/repl/narrative-profile.js";
import { resetNarrativeHedgeForTests } from "../../../src/repl/rlm-wiring.js";
import { resetReasoningMandatoryForTests } from "../../../src/rlm/backend.js";
import { parseReinforcementScore } from "../../../src/repl/learning-v3.js";
import { tmpRoot } from "../narrative-harness.js";

const model = (provider: string, id: string, price: number) => ({
  provider, id, api: "openai-completions", input: ["text"], reasoning: false,
  cost: { input: price, output: price, cacheRead: 0, cacheWrite: 0 },
});
const PRIMARY = model("acme", "session-model", 3);
const FREE = model("open", "free-model", 0);
const PAID = model("acme", "paid-backup", 1);

function hostRegistry() {
  const asked: string[] = [];
  return {
    asked,
    getAvailable: () => [PRIMARY, PAID, FREE],
    hasConfiguredAuth: () => true,
    complete: async (m: { id: string }, context: { messages: Array<{ content: string }> }) => {
      asked.push(m.id);
      if (m.id === "session-model") {
        return { role: "assistant", content: [], stopReason: "error", errorMessage: "401 Unauthorized: key revoked" };
      }
      const prompt = String(context.messages[0]?.content ?? "");
      const text = prompt.includes("REINFORCEMENT VERDICT")
        ? `1. [reinforcement] Written by ${m.id}. [score:+4]`
        : prompt.includes("REFLECTION STAGE A")
          ? `1. [what] Which value does ${m.id} see?`
          : `Summary by ${m.id}.`;
      return { role: "assistant", content: [{ type: "text", text }], stopReason: "stop", usage: { input: 5, output: 9 } };
    },
  };
}

const roots: string[] = [];
afterEach(() => {
  resetLearnerPipelineForTests();
  resetNarrativeProfileForTests();
  resetNarrativeHedgeForTests();
  resetReasoningMandatoryForTests();
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

describe("RF-3119 production wiring of the automatic fallback chain", () => {
  it("RF-3119: a failing session model is backed by the FREE configured model on both reflection stages", async () => {
    const root = tmpRoot("polyrepl-chain-wiring-");
    roots.push(root);
    rememberReflectionActive(true, root);
    const registry = hostRegistry();
    const ctx = { modelRegistry: registry, model: PRIMARY, cwd: root };
    const pre = await startPreScriptNarrative({ projectRoot: root, language: "lua", code: "x = 1", ctx, turnId: "t-chain" });
    const result = await runLearnerPipeline({
      projectRoot: root, language: "lua", code: "x = 1", ok: true, durationMs: 3, rawOutput: "",
      stateKeys: [], dumpOk: true, ctx, preNarrative: pre,
      readContext: async () => null, writeContext: async () => {},
    } as never);
    expect(result.reflection).toContain("Which value does free-model see?");
    expect(parseReinforcementScore(result.reflection ?? "")).toBe(4);
    // Cheapest first: the paid backup is never asked while the free one answers.
    expect(registry.asked).not.toContain("paid-backup");
    expect(registry.asked).toContain("session-model");
    const outcome = fs.readFileSync(journalPathFor(root), "utf8").split("\n").filter(Boolean)
      .map((l) => JSON.parse(l)).find((e) => e.event === "reflection_outcome");
    expect(outcome).toMatchObject({ prose: "model", verdict: "model" });
  }, 60_000);
});
