// RF-WASM-01 — the conformance battery for the SHIPPED WASM core.
//
// The golden corpus (`tests/fixtures/wasm-core/corpus.json`) was captured
// from the TypeScript implementation, which is the executable specification
// of the pure core. This battery replays every case through the BINARY THAT
// SHIPS with the extension and asserts the result matches.
//
// This is the gate that proves the shipped artifact is correct — the Rust
// crate has its own replay, but that one proves the SOURCE is correct; this
// one proves the PUBLISHED BYTE-LEVEL artifact is.
//
// Restriction 15: this battery adds coverage; it never weakens an existing
// test.
import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CORE_OP } from "../../src/wasm/abi.js";
import { loadCore, resetCoreForTests } from "../../src/wasm/core.js";

interface GoldenCase {
  id: string;
  op: string;
  input: unknown;
  expected: unknown;
}

const CORPUS = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "..", "fixtures", "wasm-core", "corpus.json"), "utf8"),
) as { version: number; cases: GoldenCase[] };

/** Normalize a corpus expectation into the shape the core returns. */
function normalize(caseOp: string, expected: unknown): unknown {
  const exp = expected as Record<string, unknown> | null;
  switch (caseOp) {
    case "PARSE_SENTINEL": {
      const kind =
        exp && typeof exp === "object" && typeof exp.kind === "string" ? exp.kind : null;
      const out: Record<string, unknown> = { kind };
      if (exp && typeof exp === "object") {
        for (const key of ["nonce", "payload", "error"]) {
          if (key in exp) out[key] = exp[key];
        }
      }
      return out;
    }
    case "STRIP_NOISE":
      return { text: typeof exp === "string" ? exp : "" };
    case "CHUNK_BY_TOKENS":
      return { chunks: expected };
    case "BUILD_ENVELOPE":
      return { text: typeof exp === "string" ? exp : "" };
    case "TRUNCATE_HEAD":
      return expected;
    default:
      throw new Error(`unknown op in corpus: ${caseOp}`);
  }
}

const OP_IDS: Record<string, number> = {
  PARSE_SENTINEL: CORE_OP.PARSE_SENTINEL,
  STRIP_NOISE: CORE_OP.STRIP_NOISE,
  CHUNK_BY_TOKENS: CORE_OP.CHUNK_BY_TOKENS,
  BUILD_ENVELOPE: CORE_OP.BUILD_ENVELOPE,
  TRUNCATE_HEAD: CORE_OP.TRUNCATE_HEAD,
};

describe("WASM core conformance against the golden corpus (RF-WASM-01)", () => {
  beforeEach(() => {
    resetCoreForTests();
  });

  it("RF-WASM-01: the corpus is non-empty and covers every ported op", () => {
    expect(CORPUS.cases.length).toBeGreaterThan(0);
    const ops = new Set(CORPUS.cases.map((c) => c.op));
    for (const required of [
      "PARSE_SENTINEL",
      "STRIP_NOISE",
      "CHUNK_BY_TOKENS",
      "BUILD_ENVELOPE",
      "TRUNCATE_HEAD",
    ]) {
      expect(ops.has(required)).toBe(true);
    }
  });

  it("RF-WASM-01: the shipped binary reproduces EVERY golden case", async () => {
    const core = await loadCore();
    expect(core).not.toBeNull();
    // JSON key ORDER is not part of the contract (the host parses the result
    // into an object); the CONTENT is. String payloads (envelope, noise) are
    // compared byte-for-byte by the dedicated case below.
    for (const c of CORPUS.cases) {
      const actual = core!.callJson(OP_IDS[c.op]!, c.input);
      expect(actual, `golden case ${c.id} diverged`).toEqual(normalize(c.op, c.expected));
    }
  });

  it("RF-WASM-01: the envelope case is byte-identical — the envelope is a wire format", async () => {
    const core = await loadCore();
    const c = CORPUS.cases.find((x) => x.id === "build-envelope/lua");
    expect(c).toBeDefined();
    const actual = core!.callJson<{ text: string }>(CORE_OP.BUILD_ENVELOPE, c!.input);
    expect(actual.text).toBe(c!.expected);
  });
});
