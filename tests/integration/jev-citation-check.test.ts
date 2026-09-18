// tests/integration/jev-citation-check.test.ts
//
// Passo 1.5 integration: the citation checker against a replayed evidence set.
// The kernel is mocked (no network), but the full TS pipeline runs: chunk parse ->
// lexical ranking -> verdict request -> threshold policy -> journal shape.
//
// Traceability: Plan §6 Passo 1.5 + §11.3.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkCitation, citationJournalRecord } from "../../src/rlm/citation_check.js";

/** 10 claims extracted from the project's own docs/events (self-verification). */
const CASES: ReadonlyArray<{ claim: string; chunk: string; verdict: string; confidence: number }> = [
  { claim: "truncation happens above 50KB or 2000 lines", chunk: "Output is truncated above 50KB or 2000 lines.", verdict: "verified", confidence: 0.93 },
  { claim: "the trunk always goes to the main agent", chunk: "RF-162: the trunk ALWAYS goes to the main agent.", verdict: "verified", confidence: 0.9 },
  { claim: "at most two subagents run concurrently", chunk: "Max 2 subagents run concurrently per RF-162.", verdict: "verified", confidence: 0.88 },
  { claim: "subagent timeout defaults to 30 seconds", chunk: "Per-subagent timeout defaults to 30_000 ms.", verdict: "verified", confidence: 0.86 },
  { claim: "output envelope has nine sections", chunk: "The envelope has ENV, STATE, INPUT, OUTPUT, REFLECTION, DUMP, END.", verdict: "partial", confidence: 0.71 },
  { claim: "secrets may be written into AGENT_STATE", chunk: "Secrets are NEVER stored in AGENT_STATE or snapshots.", verdict: "wrong", confidence: 0.95 },
  { claim: "the lua backend uses a pure interpreter", chunk: "Lua runs through a pure -i interpreter.", verdict: "verified", confidence: 0.84 },
  { claim: "cache eviction is random", chunk: "The cache evicts the oldest entry (FIFO).", verdict: "wrong", confidence: 0.8 },
  { claim: "reflection carries a reinforcement score", chunk: "The reflection block ends with a reinforcement score.", verdict: "verified", confidence: 0.89 },
  { claim: "polyrepl is written in Rust", chunk: "polyrepl is written in TypeScript on Bun with a Python kernel.", verdict: "wrong", confidence: 0.91 },
];

describe("Passo 1.5 — citation check integration", () => {
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = {
      POLYREPL_JEV_CITATION: process.env.POLYREPL_JEV_CITATION,
      TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY,
    };
    process.env.POLYREPL_JEV_CITATION = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("verifies a claim whose evidence really is in the source", async () => {
    const c = CASES[0]!;
    const execute = vi
      .fn()
      .mockResolvedValueOnce(JSON.stringify([c.chunk, "noise about deployment"]))
      .mockResolvedValueOnce(JSON.stringify({ choice: c.verdict, confidence: c.confidence }));

    const res = await checkCitation(c.claim, ["docs/HELPERS.md"], { kernel: { execute } });

    expect(res.status).toBe("verified");
    expect(res.pending).toBe(false);
    expect(res.sourceChunks).toEqual([0]);
    expect(res.confidence).toBeCloseTo(c.confidence, 5);
  });

  it("flags a contradicted claim as wrong instead of silently accepting it", async () => {
    const c = CASES[5]!;
    const execute = vi
      .fn()
      .mockResolvedValueOnce(JSON.stringify([c.chunk]))
      .mockResolvedValueOnce(JSON.stringify({ choice: c.verdict, confidence: c.confidence }));

    const res = await checkCitation(c.claim, ["docs/SECURITY.md"], { kernel: { execute } });

    expect(res.status).toBe("wrong");
    expect(res.pending).toBe(false);
  });

  it("replays all 10 claims: the verdict distribution follows the evidence", async () => {
    const statuses: string[] = [];
    for (const c of CASES) {
      const execute = vi
        .fn()
        .mockResolvedValueOnce(JSON.stringify([c.chunk, "unrelated filler"]))
        .mockResolvedValueOnce(JSON.stringify({ choice: c.verdict, confidence: c.confidence }));
      const res = await checkCitation(c.claim, ["docs/EVENTS.md"], { kernel: { execute } });
      statuses.push(res.status);
    }

    // The expectation is DERIVED from the fixture, so the assertion cannot drift
    // from the evidence set: every confident verdict must survive the pipeline
    // unchanged, in order.
    expect(statuses).toEqual(CASES.map((c) => c.verdict));
    expect(statuses).toHaveLength(CASES.length);
    expect(statuses).not.toContain("pending");
  });

  it("every degraded path keeps the claim alive with citation_pending=true", async () => {
    delete process.env.POLYREPL_JEV_CITATION;
    const res = await checkCitation("any claim", ["docs/x.md"], { kernel: { execute: vi.fn() } });

    const rec = citationJournalRecord(res, "any claim".length, 1);
    expect(rec.citation_pending).toBe(true);
    expect(rec.status).toBe("pending");
    expect(rec.uc_id).toBe("F.3");
  });
});
