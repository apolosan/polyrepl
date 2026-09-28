/**
 * tests/unit/learning-v3-integration.test.ts
 *
 * T-rec-04 wire integration test — exercises the COMPLETE flow:
 *   recommend.py → body_zstd_b64 → learning-v3.ts → decompressBodyField → buildRecommendedActionsBody.
 *
 * Verifies the wired behavior, not just smoke contracts (functions exist).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { zstdCompressSync } from "node:zlib";

let tmpRoot: string;

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-int-"));
  fs.mkdirSync(path.join(tmpRoot, ".agent", "learning"), { recursive: true });
  // state.json with bodies_enabled=false (default)
  fs.writeFileSync(
    path.join(tmpRoot, ".agent", "polyrepl-state.json"),
    JSON.stringify({ __polyrepl_bodies_enabled__: false }, null, 2),
  );
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function writeRecommendations(lines: Array<{ rank: number; score: number; freq: number; action_id: string; text: string; body_zstd_b64?: string }>): void {
  const payload = {
    ts: Date.now() / 1000,
    active: true,
    floor: 20,
    clusters: 1,
    cluster_id: 0,
    top_k: 3,
    degraded: null,
    lines,
  };
  fs.writeFileSync(
    path.join(tmpRoot, ".agent", "learning", "recommendations.json"),
    JSON.stringify(payload, null, 2),
  );
}

function setBodiesEnabled(enabled: boolean): void {
  const st = JSON.parse(fs.readFileSync(path.join(tmpRoot, ".agent", "polyrepl-state.json"), "utf-8"));
  st["__polyrepl_bodies_enabled__"] = enabled;
  fs.writeFileSync(path.join(tmpRoot, ".agent", "polyrepl-state.json"), JSON.stringify(st, null, 2));
}

function writeSituation(text: string): void {
  fs.writeFileSync(
    path.join(tmpRoot, ".agent", "learning", "situation.json"),
    JSON.stringify({ text, ts: Date.now() / 1000 }, null, 2),
  );
}

describe("T-rec-04 wire: decompressBodyField", () => {
  it("decompresses zstd body_zstd_b64 back to original text", async () => {
    const { decompressBodyField } = await import("../../src/repl/learning-v3");
    const original = "fetch CSV payments, fillna status_pagamento before groupby";
    const compressed = zstdCompressSync(Buffer.from(original, "utf-8"));
    const b64 = compressed.toString("base64");
    const line = { rank: 1, score: 0.9, freq: 1, action_id: "1", text: "stale", body_zstd_b64: b64 };
    expect(decompressBodyField(line)).toBe(original);
  });

  it("returns undefined when body_zstd_b64 absent", async () => {
    const { decompressBodyField } = await import("../../src/repl/learning-v3");
    expect(decompressBodyField({ rank: 1, score: 0.9, freq: 1, action_id: "1", text: "x" })).toBeUndefined();
  });
});

describe("T-rec-04 wire: buildRecommendedActionsBody integrated", () => {
  it("renders verbatim when __polyrepl_bodies_enabled__=false (rollback path)", async () => {
    setBodiesEnabled(false);
    writeRecommendations([
      { rank: 1, score: 0.9, freq: 3, action_id: "1", text: "fetch CSV payments" },
    ]);
    const { buildRecommendedActionsBody } = await import("../../src/repl/learning-v3");
    const body = buildRecommendedActionsBody(tmpRoot);
    expect(body).toBeDefined();
    // Verbatim: line "1. [score 0.9 x3] fetch CSV payments" should appear (learning.v3.line template)
    expect(body!).toMatch(/1\..*score 0\.9.*x3.*fetch CSV payments/);
    // Should NOT contain framing template
    expect(body!).not.toMatch(/Similar situation/);
  });

  it("renders framed text when bodies_enabled=true AND body_zstd_b64 present", async () => {
    setBodiesEnabled(true);
    writeSituation("env: python REPL, locale pt-br");
    const original = "fillna status_pagamento before groupby";
    const compressed = zstdCompressSync(Buffer.from(original, "utf-8"));
    writeRecommendations([
      { rank: 1, score: 0.9, freq: 3, action_id: "1", text: "stale", body_zstd_b64: compressed.toString("base64") },
    ]);
    const { buildRecommendedActionsBody } = await import("../../src/repl/learning-v3");
    const body = buildRecommendedActionsBody(tmpRoot);
    expect(body).toBeDefined();
    // Should contain the framing template with decompressed body and situation signal
    expect(body!).toMatch(/Similar situation in the past/);
    expect(body!).toMatch(new RegExp(original.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    expect(body!).toMatch(/env: python REPL, locale pt-br/);
    // Should NOT contain verbatim line format
    expect(body!).not.toMatch(/score 0\.9 x3/);
  });

  it("falls back to text when body_zstd_b64 absent even with framing enabled", async () => {
    setBodiesEnabled(true);
    writeSituation("env: fallback test");
    writeRecommendations([
      { rank: 1, score: 0.5, freq: 1, action_id: "1", text: "fallback narrative" },
    ]);
    const { buildRecommendedActionsBody } = await import("../../src/repl/learning-v3");
    const body = buildRecommendedActionsBody(tmpRoot);
    expect(body).toBeDefined();
    expect(body!).toMatch(/Similar situation in the past/);
    expect(body!).toMatch(/fallback narrative/);
  });
});
