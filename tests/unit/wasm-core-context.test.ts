// RF-WASM-10 — the conformance battery for the CONTEXT registry core
// (Phase 3, module #5: `repl/context` + `repl/context-store`).
//
// The golden corpus (`tests/fixtures/wasm-core/context-corpus.json`) was
// captured from the TypeScript implementation — the executable specification
// of the pure core. This battery replays every case through the BINARY THAT
// SHIPS with the extension and asserts the result matches.
//
// It also proves the DELEGATION is transparent (RF-WASM-04): the shell
// functions return the SAME result whether the core answers or the
// TypeScript fallback does.
//
// Restriction 15: this battery adds coverage; it never weakens an existing
// test.
import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CORE_OP } from "../../src/wasm/abi.js";
import { loadCore, resetCoreForTests, setCorePathOverride } from "../../src/wasm/core.js";
import { findContextByTopic, suggestMnemonicKey } from "../../src/repl/context-store.js";
import { parseContextReadOutput } from "../../src/repl/context.js";

interface GoldenCase {
  id: string;
  op: string;
  input: Record<string, unknown>;
  expected: unknown;
}

const CORPUS = JSON.parse(
  readFileSync(
    resolve(import.meta.dirname, "..", "fixtures", "wasm-core", "context-corpus.json"),
    "utf8",
  ),
) as { version: number; cases: GoldenCase[] };

const OP_IDS: Record<string, number> = {
  CONTEXT_SUGGEST_KEY: CORE_OP.CONTEXT_SUGGEST_KEY,
  CONTEXT_FIND_BY_TOPIC: CORE_OP.CONTEXT_FIND_BY_TOPIC,
  CONTEXT_PARSE_READ_OUTPUT: CORE_OP.CONTEXT_PARSE_READ_OUTPUT,
};

describe("WASM core conformance for the CONTEXT registry core (RF-WASM-10)", () => {
  beforeEach(() => {
    resetCoreForTests();
  });

  it("RF-WASM-10: the context corpus is non-empty and covers every ported op", () => {
    expect(CORPUS.cases.length).toBeGreaterThan(0);
    const ops = new Set(CORPUS.cases.map((c) => c.op));
    for (const required of [
      "CONTEXT_SUGGEST_KEY",
      "CONTEXT_FIND_BY_TOPIC",
      "CONTEXT_PARSE_READ_OUTPUT",
    ]) {
      expect(ops.has(required)).toBe(true);
    }
  });

  it("RF-WASM-10: the shipped binary reproduces EVERY context golden case", async () => {
    const core = await loadCore();
    expect(core).not.toBeNull();
    for (const c of CORPUS.cases) {
      const actual = core!.callJson(OP_IDS[c.op]!, c.input);
      expect(actual, `context golden case ${c.id} diverged`).toEqual(c.expected);
    }
  });

  it("RF-WASM-10: the shell delegation is transparent — the core and the fallback agree", async () => {
    const core = await loadCore();
    expect(core).not.toBeNull();
    const keyCase = CORPUS.cases.find((c) => c.op === "CONTEXT_SUGGEST_KEY")!;
    const viaCore = core!.callJson<{ key: string }>(CORE_OP.CONTEXT_SUGGEST_KEY, keyCase.input);
    expect(suggestMnemonicKey(keyCase.input.intent as string)).toBe(viaCore.key);

    const topicCase = CORPUS.cases.find(
      (c) => c.id === "context-find-by-topic/single-match",
    )!;
    const entries = topicCase.input.entries as [string, Record<string, unknown>][];
    const state = Object.fromEntries(entries) as Record<string, unknown>;
    const match = findContextByTopic(state, topicCase.input.topic as string);
    expect(match?.key).toBe((topicCase.expected as { key: string }).key);

    const readCase = CORPUS.cases.find(
      (c) => c.op === "CONTEXT_PARSE_READ_OUTPUT" && c.expected !== null,
    )!;
    const parsed = parseContextReadOutput(readCase.input.output as string);
    expect(parsed).toEqual((readCase.expected as { context: unknown }).context);
  });

  it("RF-WASM-10: a missing binary degrades to the TypeScript implementation", async () => {
    resetCoreForTests();
    setCorePathOverride(null);
    expect(await loadCore()).toBeNull();
    const keyCase = CORPUS.cases.find((c) => c.op === "CONTEXT_SUGGEST_KEY")!;
    expect(suggestMnemonicKey(keyCase.input.intent as string)).toBe(
      (keyCase.expected as { key: string }).key,
    );
  });
});
