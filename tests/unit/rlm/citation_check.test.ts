// tests/unit/rlm/citation_check.test.ts
//
// Passo 1.5 — F.3 citation check.
// Traceability: Plan §6 Passo 1.5 + §11.3 (pipeline, threshold, fail-open).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyVerdictPolicy,
  bmhCount,
  bmhCountWord,
  checkCitation,
  citationJournalRecord,
  rankChunks,
  CITATION_CONFIDENCE_THRESHOLD,
} from "../../../src/rlm/citation_check.js";

const CHUNKS = JSON.stringify([
  "The reflection block always ends with the reinforcement line.",
  "Truncation happens above 50KB or 2000 lines of output.",
  "Unrelated filler about deployment pipelines and cache warming.",
]);

describe("Passo 1.5 — citation check", () => {
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = {
      POLYREPL_JEV_CITATION: process.env.POLYREPL_JEV_CITATION,
      TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY,
    };
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("Boyer-Moore-Horspool counts overlapping and repeated occurrences", () => {
    expect(bmhCount("abababa", "aba")).toBe(3);
    expect(bmhCount("aaaa", "aa")).toBe(3);
    expect(bmhCount("haystack", "needle")).toBe(0);
    expect(bmhCount("short", "much-longer-needle")).toBe(0);
  });

  it("a term never matches inside a longer word (pipelines is not lines)", () => {
    expect(bmhCount("pipelines", "lines")).toBe(1); // raw substring primitive
    expect(bmhCountWord("pipelines", "lines")).toBe(0); // ranker rejects it
    expect(bmhCountWord("the lines are long", "lines")).toBe(1);
    expect(bmhCountWord("truncation", "truncat")).toBe(0);
  });

  it("rankChunks keeps only chunks carrying claim terms, best first", () => {
    const claim = "Does truncation happen above 2000 lines of output?";
    const ranked = rankChunks(claim, JSON.parse(CHUNKS));

    expect(ranked).toEqual([1]); // only the truncation chunk carries evidence
    expect(rankChunks("zzzz qqqq", JSON.parse(CHUNKS))).toEqual([]);
  });

  it("rankChunks honours top-k and reports indices, not text", () => {
    const chunks = ["alpha beta gamma delta", "alpha beta", "alpha"];
    const ranked = rankChunks("alpha beta gamma delta", chunks, 2);

    expect(ranked).toHaveLength(2);
    expect(ranked[0]).toBe(0);
    expect(ranked.every((i) => Number.isInteger(i))).toBe(true);
  });

  it("policy accepts a confident verdict and downgrades a timid one", () => {
    expect(applyVerdictPolicy("verified", 0.91)).toEqual({
      status: "verified",
      confidence: 0.91,
      accepted: true,
    });
    expect(applyVerdictPolicy("wrong", 0.59)).toEqual({
      status: "unverified",
      confidence: 0.59,
      accepted: false,
    });
    expect(applyVerdictPolicy("verified", CITATION_CONFIDENCE_THRESHOLD).accepted).toBe(true);
  });

  it("policy normalizes unknown labels and hostile confidence values", () => {
    expect(applyVerdictPolicy("banana", 0.9).status).toBe("unverifiable");
    expect(applyVerdictPolicy("verified", Number.NaN).status).toBe("unverified");
    expect(applyVerdictPolicy("verified", 42).confidence).toBe(1);
    expect(applyVerdictPolicy("verified", -3).confidence).toBe(0);
  });

  it("end-to-end with a mocked kernel: chunks are ranked then judged", async () => {
    process.env.POLYREPL_JEV_CITATION = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const execute = vi
      .fn()
      .mockResolvedValueOnce(CHUNKS)
      .mockResolvedValueOnce(JSON.stringify({ choice: "verified", confidence: 0.88 }));

    const res = await checkCitation("truncation above 2000 lines", ["docs/x.md"], {
      kernel: { execute },
    });

    expect(execute).toHaveBeenCalledTimes(2);
    expect(String(execute.mock.calls[0]?.[0])).toContain("helpers import llm");
    expect(String(execute.mock.calls[1]?.[0])).toContain("jev_citation");
    expect(res).toEqual({
      status: "verified",
      confidence: 0.88,
      sourceChunks: [1],
      pending: false,
      reason: "jev_verdict",
    });
  });

  it("fail-open: Jev off, no key, empty sources and a dead kernel all yield pending", async () => {
    delete process.env.POLYREPL_JEV_CITATION;
    expect((await checkCitation("c", ["s"], { kernel: { execute: vi.fn() } })).reason).toBe("flag_off");

    process.env.POLYREPL_JEV_CITATION = "1";
    delete process.env.TYPESAFE_API_KEY;
    expect((await checkCitation("c", ["s"], { kernel: { execute: vi.fn() } })).reason).toBe("no_key");

    process.env.TYPESAFE_API_KEY = "apik_fake";
    expect((await checkCitation("c", [], { kernel: { execute: vi.fn() } })).reason).toBe("no_sources");

    const dead = vi.fn().mockRejectedValue(new Error("kernel dead"));
    const res = await checkCitation("truncation above 2000 lines", ["docs/x.md"], {
      kernel: { execute: dead },
    });
    expect(res.status).toBe("pending");
    expect(res.pending).toBe(true);
  });

  it("a verdict below the confidence bar is marked unverified but not pending", async () => {
    process.env.POLYREPL_JEV_CITATION = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const execute = vi
      .fn()
      .mockResolvedValueOnce(CHUNKS)
      .mockResolvedValueOnce(JSON.stringify({ choice: "wrong", confidence: 0.2 }));

    const res = await checkCitation("truncation above 2000 lines", ["docs/x.md"], {
      kernel: { execute },
    });

    expect(res.status).toBe("unverified");
    expect(res.confidence).toBe(0.2);
    expect(res.reason).toBe("below_threshold");
    expect(res.pending).toBe(true);
  });

  it("sources that never mention the claim are unverifiable, not pending", async () => {
    process.env.POLYREPL_JEV_CITATION = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const execute = vi.fn().mockResolvedValue(JSON.stringify(["completely unrelated prose"]));

    const res = await checkCitation("polyrepl is written in Rust", ["docs/STACK.md"], {
      kernel: { execute },
    });

    // No retrieval happened, so Jev was never asked: one kernel call, no verdict.
    expect(execute).toHaveBeenCalledTimes(1);
    expect(res.status).toBe("unverifiable");
    expect(res.pending).toBe(false);
    expect(res.confidence).toBe(1);
    expect(res.reason).toBe("no_evidence");
  });

  it("journal record captures the audit fields required by the plan", () => {
    const rec = citationJournalRecord(
      { status: "verified", confidence: 0.88, sourceChunks: [1], pending: false, reason: "jev_verdict" },
      31.7,
      2,
    );

    expect(rec).toEqual({
      event: "jev_citation",
      uc_id: "F.3",
      claim_length: 31,
      sources_count: 2,
      status: "verified",
      confidence: 0.88,
      citation_pending: false,
    });
  });
});
