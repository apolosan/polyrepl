// tests/unit/subtasks.test.ts — TDD tests for the [SUBTASKS] decomposition pipeline.
//
// RF-160: subtask decomposition pipeline (sub-LLM) with deterministic fallback.
// RF-161: trunk/branch/individual + parallel/sequential classification.
// RNF-27: subtasks never break the main turn (Fall-back degradation).
// RNF-28: deterministic ordering (trunk first, then branch, then individual).
//
// Mirrors the existing context.ts pattern (Prompt Chaining + Strategy +
// Fall-back) — same createFakeBackend seam used by llm-query/context tests.

import { describe, expect, it } from "vitest";

import { rememberLocale, resetLiveLocaleForTests } from "../../src/i18n/index.js";
import { createFakeBackend } from "../../src/rlm/backend.js";
import {
  buildSubtasksPrompt,
  parseSubtasksResponse,
  classifySubtasks,
  orderSubtasks,
  generateSubtasks,
  SUBTASKS_CAP,
  type Subtask,
  type SubtaskKind,
  type SubtaskMode,
} from "../../src/repl/subtasks.js";

const sampleInput = 'local x = 1\nprint(x)\nlocal y = 2\nfs.read_file("a.txt")';

describe("buildSubtasksPrompt (RF-160)", () => {
  it("RF-160: prompt carries the script body and the char limit", () => {
    const p = buildSubtasksPrompt(sampleInput, "lua");
    expect(p).toContain("local x = 1");
    expect(p).toContain(String(SUBTASKS_CAP));
  });

  it("RF-160: prompt caps oversized scripts before sending (print-gating)", () => {
    const big = "x = 1\n".repeat(20000);
    const p = buildSubtasksPrompt(big, "python");
    expect(p.length).toBeLessThan(big.length);
    expect(p).toMatch(/truncated|chars cut|cap/i);
  });

  it("RF-160: prompt names the canonical kind+mode enums explicitly", () => {
    const p = buildSubtasksPrompt(sampleInput, "lua");
    expect(p).toContain("trunk");
    expect(p).toContain("branch");
    expect(p).toContain("individual");
    expect(p).toContain("parallel");
    expect(p).toContain("sequential");
  });

  it("RF-160: prompt requires JSON output and forbids prose around it", () => {
    const p = buildSubtasksPrompt(sampleInput, "lua");
    expect(p).toMatch(/json/i);
    expect(p).toMatch(/no preamble|only the json/i);
  });
});

describe("parseSubtasksResponse (RF-160)", () => {
  it("RF-160: parses a clean JSON array of subtasks", () => {
    const out = parseSubtasksResponse(JSON.stringify([
      { title: "main logic", kind: "trunk", mode: "parallel" },
      { title: "side read", kind: "branch", mode: "sequential" },
    ]));
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ title: "main logic", kind: "trunk", mode: "parallel" });
    expect(out[1]).toMatchObject({ title: "side read", kind: "branch", mode: "sequential" });
  });

  it("RF-160: tolerates prose wrapped around the JSON (markdown fences, comments)", () => {
    const raw = "Here you go:\n```json\n[{\"title\":\"a\",\"kind\":\"trunk\",\"mode\":\"parallel\"}]\n```\nDone.";
    const out = parseSubtasksResponse(raw);
    expect(out).toHaveLength(1);
    expect(out[0]?.title).toBe("a");
  });

  it("RF-160: invalid JSON throws a typed error (caller degrades)", () => {
    expect(() => parseSubtasksResponse("not json at all")).toThrow(/invalid subtasks json/i);
  });

  it("RF-160: missing required field rejects that entry but keeps others", () => {
    const out = parseSubtasksResponse(JSON.stringify([
      { title: "ok", kind: "trunk", mode: "parallel" },
      { title: "bad", kind: "BOGUS", mode: "parallel" } as unknown as Subtask,
      { title: "ok2", kind: "branch", mode: "sequential" },
    ]));
    expect(out.map((s) => s.title)).toEqual(["ok", "ok2"]);
  });

  it("RF-160: rejects empty arrays (must have at least the trunk)", () => {
    expect(() => parseSubtasksResponse("[]")).toThrow(/no subtasks/i);
  });

  it("RF-160: enforces exactly one trunk when present (rejects 0 or >1)", () => {
    expect(() => parseSubtasksResponse(JSON.stringify([
      { title: "a", kind: "trunk", mode: "parallel" },
      { title: "b", kind: "trunk", mode: "parallel" },
    ]))).toThrow(/exactly one trunk/i);
    expect(() => parseSubtasksResponse(JSON.stringify([
      { title: "a", kind: "branch", mode: "parallel" },
    ]))).toThrow(/exactly one trunk/i);
  });

  it("RF-160: each title is trimmed and bounded (max 80 chars)", () => {
    const longTitle = "x".repeat(500);
    const out = parseSubtasksResponse(JSON.stringify([
      { title: "  ok  ", kind: "trunk", mode: "parallel" },
      { title: longTitle, kind: "branch", mode: "sequential" },
    ]));
    expect(out[0]?.title).toBe("ok");
    expect(out[1]?.title.length).toBeLessThanOrEqual(80);
  });
});

describe("classifySubtasks — kind validation (RF-161)", () => {
  it("RF-161: only accepts canonical kinds trunk/branch/individual", () => {
    for (const k of ["trunk", "branch", "individual"] as SubtaskKind[]) {
      expect(classifySubtasks([{ title: "x", kind: k, mode: "parallel" }])).toHaveLength(1);
    }
  });

  it("RF-161: rejects unknown kinds (silently dropped, never injected into envelope)", () => {
    const out = classifySubtasks([
      { title: "ok", kind: "trunk", mode: "parallel" },
      { title: "bad", kind: "main" as unknown as SubtaskKind, mode: "parallel" },
    ]);
    expect(out.map((s) => s.title)).toEqual(["ok"]);
  });
});

describe("orderSubtasks (RNF-28)", () => {
  it("RNF-28: trunk first, then branches, then individuals — regardless of input order", () => {
    const out = orderSubtasks([
      { title: "i", kind: "individual", mode: "parallel" },
      { title: "t", kind: "trunk", mode: "parallel" },
      { title: "b", kind: "branch", mode: "sequential" },
    ]);
    expect(out.map((s) => s.title)).toEqual(["t", "b", "i"]);
  });

  it("RNF-28: deterministic order preserved across repeated runs", () => {
    const seed: Subtask[] = [
      { title: "b2", kind: "branch", mode: "parallel" },
      { title: "b1", kind: "branch", mode: "sequential" },
      { title: "i1", kind: "individual", mode: "parallel" },
      { title: "t", kind: "trunk", mode: "parallel" },
      { title: "b3", kind: "branch", mode: "sequential" },
    ];
    const a = orderSubtasks(seed).map((s) => s.title);
    const b = orderSubtasks(seed).map((s) => s.title);
    expect(a).toEqual(b);
  });

  it("RNF-28: parallel-mode tasks are placed BEFORE sequential-mode within their kind", () => {
    const out = orderSubtasks([
      { title: "b-seq", kind: "branch", mode: "sequential" },
      { title: "b-par", kind: "branch", mode: "parallel" },
      { title: "i-seq", kind: "individual", mode: "sequential" },
      { title: "i-par", kind: "individual", mode: "parallel" },
      { title: "t", kind: "trunk", mode: "parallel" },
    ]);
    // trunk first
    expect(out[0]?.title).toBe("t");
    // branches: parallel before sequential
    const branchOrder = out.filter((s) => s.kind === "branch").map((s) => s.title);
    expect(branchOrder).toEqual(["b-par", "b-seq"]);
    // individuals: parallel before sequential
    const individualOrder = out.filter((s) => s.kind === "individual").map((s) => s.title);
    expect(individualOrder).toEqual(["i-par", "i-seq"]);
  });
});

describe("generateSubtasks (RF-160, RF-161, RNF-27)", () => {
  it("RF-160: parses sub-LLM response into structured Subtask list (single subcall)", async () => {
    const response = JSON.stringify([
      { title: "main work", kind: "trunk", mode: "parallel" },
      { title: "audit", kind: "branch", mode: "sequential" },
      { title: "summarize", kind: "individual", mode: "parallel" },
    ]);
    const backend = createFakeBackend([response]);
    const r = await generateSubtasks(
      { input: sampleInput, language: "lua" },
      (p) => backend.complete(p),
    );
    expect(r.state?.subtasks).toHaveLength(3);
    expect(r.llmUsed).toBe(true);
    expect(r.state?.subtasks[0]?.kind).toBe("trunk");
    expect(backend.calls).toHaveLength(1);
  });

  it("RNF-27: no sub-LLM — deterministic fallback with one synthetic trunk", async () => {
    rememberLocale("en-us");
    try {
      const r = await generateSubtasks(
        { input: sampleInput, language: "lua" },
        undefined,
      );
      expect(r.state).not.toBeNull();
      expect(r.state?.subtasks).toHaveLength(1);
      expect(r.state?.subtasks[0]).toMatchObject({ kind: "trunk", mode: "parallel" });
      expect(r.llmUsed).toBe(false);
      // RF-SYNTHETIC-NOTICE-LOCALE: en-us notice body must be English.
      expect(r.notice).toMatch(/unavailable|not active|synthetic/i);
    } finally {
      resetLiveLocaleForTests();
    }
  });

  it("RNF-27: parse failure — degrades to synthetic trunk + notice (NEVER throws to caller)", async () => {
    const backend = createFakeBackend(["garbage — not JSON"]);
    const r = await generateSubtasks(
      { input: sampleInput, language: "lua" },
      (p) => backend.complete(p),
    );
    expect(r.state?.subtasks).toHaveLength(1);
    expect(r.state?.subtasks[0]?.kind).toBe("trunk");
    expect(r.notice).toMatch(/parse|invalid/i);
  });

  it("RF-160: backend error — degrades to synthetic trunk + notice (NEVER throws)", async () => {
    const backend = createFakeBackend(() => {
      throw new Error("provider-down-9988");
    });
    const r = await generateSubtasks(
      { input: sampleInput, language: "lua" },
      (p) => backend.complete(p),
    );
    expect(r.state?.subtasks).toHaveLength(1);
    expect(r.state?.subtasks[0]?.kind).toBe("trunk");
    expect(r.notice).toContain("provider-down-9988");
  });

  it("RF-160: when sub-LLM returns NO trunk, inject a synthetic one to enforce the invariant", async () => {
    const backend = createFakeBackend([JSON.stringify([
      { title: "audit", kind: "branch", mode: "parallel" },
    ])]);
    const r = await generateSubtasks(
      { input: sampleInput, language: "lua" },
      (p) => backend.complete(p),
    );
    const trunks = r.state?.subtasks.filter((s) => s.kind === "trunk") ?? [];
    expect(trunks).toHaveLength(1);
    expect(r.notice).toMatch(/trunk/i);
  });

  it("RNF-27: result NEVER throws — even on total backend failure", async () => {
    const backend = createFakeBackend(() => {
      throw new Error("BOOM");
    });
    await expect(
      generateSubtasks({ input: "x", language: "lua" }, (p) => backend.complete(p)),
    ).resolves.toBeDefined();
  });

  it("RNF-28: returned subtasks are sorted in canonical order (trunk first)", async () => {
    const response = JSON.stringify([
      { title: "audit", kind: "branch", mode: "sequential" },
      { title: "main", kind: "trunk", mode: "parallel" },
      { title: "summary", kind: "individual", mode: "parallel" },
    ]);
    const backend = createFakeBackend([response]);
    const r = await generateSubtasks(
      { input: sampleInput, language: "lua" },
      (p) => backend.complete(p),
    );
    expect(r.state?.subtasks[0]?.kind).toBe("trunk");
  });
});

describe("SUBTASKS_CAP (RNF-27 size discipline)", () => {
  it("RNF-27: SUBTASKS_CAP is at most 4000 chars (consistent with context caps)", () => {
    expect(SUBTASKS_CAP).toBeGreaterThan(0);
    expect(SUBTASKS_CAP).toBeLessThanOrEqual(4000);
  });
});

describe("context-aware decomposition (RF-166)", () => {
  it("RF-166: prompt carries the previous [CONTEXT] text when supplied", () => {
    const p = buildSubtasksPrompt(sampleInput, "lua", { previousContext: "AGENT HAS BEEN: writing tests for the envelope section" });
    expect(p).toContain("previous context");
    expect(p).toContain("writing tests for the envelope section");
  });

  it("RF-166: prompt does NOT mention previous context when none is supplied (first-call path)", () => {
    const p = buildSubtasksPrompt(sampleInput, "lua");
    expect(p).not.toContain("PREVIOUS CONTEXT");
    // First-call prompt should still ask for full decomposition based on the script alone.
    expect(p).toMatch(/SCRIPT alone/i);
  });

  it("RF-166: prompt tells the sub-LLM that branches EXTEND the context thread and individuals are ORTHOGONAL", () => {
    const p = buildSubtasksPrompt(sampleInput, "lua", { previousContext: "ctx-9981" });
    expect(p).toMatch(/branch.*extend|extend.*context.*thread/i);
    expect(p).toMatch(/individual.*orthogonal|orthogonal.*context/i);
  });

  it("RF-166: trunk is positioned as the NEXT STEP in the narrative when context exists", () => {
    const p = buildSubtasksPrompt(sampleInput, "lua", { previousContext: "ctx-1122" });
    expect(p).toMatch(/trunk.*next step|next step.*narrative/i);
  });

  it("RF-166: generateSubtasks accepts previousContext and threads it into the prompt", async () => {
    const response = JSON.stringify([
      { title: "continue work", kind: "trunk", mode: "parallel" },
    ]);
    const backend = createFakeBackend([response]);
    const r = await generateSubtasks(
      { input: sampleInput, language: "lua", previousContext: "ALREADY-WORKING-ON: project bootstrap" },
      (p) => backend.complete(p),
    );
    expect(backend.calls[0]!.prompt).toContain("ALREADY-WORKING-ON: project bootstrap");
    expect(r.state?.subtasks[0]?.title).toBe("continue work");
  });

  it("RF-166: previous context is hard-capped before sending (no unbounded growth)", () => {
    const big = "x".repeat(20000);
    const p = buildSubtasksPrompt(sampleInput, "lua", { previousContext: big });
    expect(p.length).toBeLessThan(20000 + 5000); // big + prompt overhead, capped
    expect(p).toMatch(/truncated|chars cut|cap/i);
  });

  it("RF-166: when previousContext is empty string, prompt omits the context section (NOT undefined)", () => {
    const p = buildSubtasksPrompt(sampleInput, "lua", { previousContext: "" });
    expect(p).not.toContain("PREVIOUS CONTEXT");
  });
});


describe("mode validation (RF-161)", () => {
  it("RF-161: only accepts parallel or sequential modes", () => {
    expect(classifySubtasks([
      { title: "a", kind: "trunk", mode: "parallel" },
      { title: "b", kind: "branch", mode: "sequential" },
    ])).toHaveLength(2);
  });

  it("RF-161: unknown mode → entry dropped", () => {
    const out = classifySubtasks([
      { title: "ok", kind: "trunk", mode: "parallel" },
      { title: "bad", kind: "branch", mode: "sync" as unknown as SubtaskMode },
    ]);
    expect(out.map((s) => s.title)).toEqual(["ok"]);
  });


// ===========================================================================
// RF-SYNTHETIC-NOTICE-LOCALE + RF-SUBAGENT-MARKER-LOCALE:
// Synthetic trunk fallback notice MUST be locale-aware.
// Subagent summary markers MUST be rendered via subagent.summary.* catalog keys.
// ===========================================================================
describe("generateSubtasks — synthetic notice + subagent markers per locale (RF-SYNTHETIC-NOTICE-LOCALE, RF-SUBAGENT-MARKER-LOCALE)", () => {
  it("RF-SYNTHETIC-NOTICE-LOCALE: en-us synthetic fallback notice is in English", async () => {
    rememberLocale("en-us");
    try {
      const r = await generateSubtasks({ input: sampleInput, language: "lua" }, undefined);
      expect(r.notice).not.toBeNull();
      // English keywords expected
      expect(r.notice).toMatch(/unavailable|not active|synthetic/i);
      expect(r.notice).not.toMatch(/indispon[íi]vel|sint[ée]tico/i);
    } finally {
      resetLiveLocaleForTests();
    }
  });

  it("RF-SYNTHETIC-NOTICE-LOCALE: pt-br synthetic fallback notice is in pt-br", async () => {
    rememberLocale("pt-br");
    try {
      const r = await generateSubtasks({ input: sampleInput, language: "lua" }, undefined);
      expect(r.notice).not.toBeNull();
      // Portuguese keywords expected
      expect(r.notice).toMatch(/indispon[íi]vel|sint[ée]tico|n[ãa]o dispon[íi]vel/i);
    } finally {
      resetLiveLocaleForTests();
    }
  });
});

});
