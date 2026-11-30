// RF-WASM-CC-01..03: the SHIPPED WASM core reproduces the Claude Code host corpus
// (captured from the TypeScript specification). These JSON-heavy ops are verified ports, not
// the runtime path: marshalling JSON across the WASM boundary measured 4-12x slower than V8
// (ADR 0026), so the host keeps its results identical whether or not the core is loaded.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CORE_OP } from "../../../src/wasm/abi.js";
import { loadCore, resetCoreForTests } from "../../../src/wasm/core.js";
import { resetSyncCoreForTests, setSyncCoreEnabled } from "../../../src/wasm/sync-ops.js";
import { readTranscriptText, toMcpInputSchema } from "../../../src/claude/host.js";
import { renderContextDocument } from "../../../src/clm/context-document.js";
import { digestMessages } from "../../../src/clm/projection.js";

/** The host-side function under each op (the TypeScript specification). */
function viaHost(c: Case): unknown {
  switch (c.op) {
    case "MCP_INPUT_SCHEMA": return toMcpInputSchema(c.input.schema);
    case "TRANSCRIPT_MESSAGES": return { messages: readTranscriptText(c.input.text, c.input.now) };
    case "CLM_RENDER": {
      const snap = renderContextDocument(c.input.messages, { revision: c.input.revision, documentSeed: c.input.documentSeed });
      return { text: snap.text, blocks: snap.blocks.map(({ source: _s, ...b }) => b), sourcesKept: snap.blocks.every((b, i) => b.source === c.input.messages[i]) };
    }
    case "CLM_DIGEST": return { digest: digestMessages(c.input.messages) };
  }
}

interface Case { id: string; op: "MCP_INPUT_SCHEMA" | "TRANSCRIPT_MESSAGES" | "CLM_RENDER" | "CLM_DIGEST"; input: any; expected: unknown }
const CORPUS = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "..", "..", "fixtures", "wasm-core", "claude-host-corpus.json"), "utf8"),
) as { cases: Case[] };

beforeEach(() => resetCoreForTests());
afterEach(() => resetSyncCoreForTests());

describe("RF-WASM-CC: Claude Code host ops in the shipped core", () => {
  it("RF-WASM-CC-01: the corpus covers both ops with enough cases", () => {
    expect(CORPUS.cases.filter((c) => c.op === "MCP_INPUT_SCHEMA").length).toBeGreaterThanOrEqual(8);
    expect(CORPUS.cases.filter((c) => c.op === "TRANSCRIPT_MESSAGES").length).toBeGreaterThanOrEqual(10);
    expect(CORPUS.cases.filter((c) => c.op === "CLM_RENDER").length).toBeGreaterThanOrEqual(10);
    expect(CORPUS.cases.filter((c) => c.op === "CLM_DIGEST").length).toBeGreaterThanOrEqual(10);
  });

  it.each(CORPUS.cases.map((c) => [c.id, c] as const))("RF-WASM-CC-02: shipped binary reproduces %s", async (_id, c) => {
    const core = await loadCore();
    expect(core, "the shipped WASM core must load").not.toBeNull();
    expect(core!.callJson(CORE_OP[c.op], c.input, true)).toEqual(c.expected);
  });

  it("RF-WASM-CC-03: host results are identical whether or not the core is loaded (no hot-path regression)", async () => {
    await loadCore();
    for (const c of CORPUS.cases) {
      const viaCore = viaHost(c);
      setSyncCoreEnabled(false);
      const viaTs = viaHost(c);
      setSyncCoreEnabled(true);
      expect(viaCore, c.id).toEqual(viaTs);
    }
  });
});
