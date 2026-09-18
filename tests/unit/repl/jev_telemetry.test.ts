// tests/unit/repl/jev_telemetry.test.ts
//
// Passo 4.2 — cost telemetry. Traceability: Plan §6 Passo 4.2
// (event shape, no-leak posture, latency tracking, cache accounting).

import { describe, expect, it } from "vitest";
import {
  JEV_CALL_EVENT,
  KNOWN_JEV_USE_CASES,
  aggregateJevCalls,
  callsPerTurn,
  jevCallRecord,
  sanitizeDecision,
  type JevCallRecord,
} from "../../../src/repl/jev_telemetry.js";

describe("Passo 4.2 — jev_call telemetry", () => {
  describe("event shape", () => {
    it("carries exactly the documented metadata fields", () => {
      const record = jevCallRecord({
        ucId: "B.3", inputTokens: 350, outputTokens: 20, latencyMs: 120, cacheHit: false, decision: "open", model: "jev-1.13.0",
      });

      expect(record).toEqual({
        event: JEV_CALL_EVENT,
        uc_id: "B.3",
        input_tokens: 350,
        output_tokens: 20,
        total_tokens: 370,
        latency_ms: 120,
        cache_hit: false,
        decision: "open",
        model: "jev-1.13.0",
      });
    });

    it("the shipped use-case list matches the modules that exist", () => {
      expect([...KNOWN_JEV_USE_CASES]).toEqual(["F.1", "F.2", "F.3", "B.3", "B.5", "I.1"]);
    });

    it("hostile numbers are clamped instead of poisoning the totals", () => {
      const record = jevCallRecord({ ucId: "F.2", inputTokens: -5, outputTokens: Number.NaN, latencyMs: -1 });

      expect(record.input_tokens).toBe(0);
      expect(record.output_tokens).toBe(0);
      expect(record.latency_ms).toBe(0);
      expect(record.total_tokens).toBe(0);
    });
  });

  describe("no-leak posture", () => {
    it("extra payload keys never reach the record", () => {
      const hostile = {
        ucId: "F.3",
        inputTokens: 10,
        state: "apik_live_secret_value",
        questions: { q: "secret question" },
      } as unknown as Parameters<typeof jevCallRecord>[0];

      const record = jevCallRecord(hostile);

      expect(Object.keys(record).sort()).toEqual(
        ["cache_hit", "decision", "event", "input_tokens", "latency_ms", "model", "output_tokens", "total_tokens", "uc_id"]);
      expect(JSON.stringify(record)).not.toContain("apik_live_secret_value");
      expect(JSON.stringify(record)).not.toContain("secret question");
    });

    it("a decision label cannot smuggle a payload or a key through", () => {
      expect(sanitizeDecision("open\napi_key=apik_secret value")).toBe("openapi_keyapik_secretvalue");
      expect(sanitizeDecision({ toString: () => "closed" })).toBe("closed");
      expect(sanitizeDecision(undefined)).toBe("");
      expect(sanitizeDecision("x".repeat(200))).toHaveLength(64);
    });
  });

  describe("aggregation", () => {
    const rows: JevCallRecord[] = [
      jevCallRecord({ ucId: "B.3", inputTokens: 100, outputTokens: 10, latencyMs: 10, cacheHit: true }),
      jevCallRecord({ ucId: "B.3", inputTokens: 100, outputTokens: 10, latencyMs: 20 }),
      jevCallRecord({ ucId: "B.5", inputTokens: 100, outputTokens: 10, latencyMs: 30 }),
      jevCallRecord({ ucId: "I.1", inputTokens: 100, outputTokens: 10, latencyMs: 400 }),
    ];

    it("totals, cache hits and the nearest-rank p95 are correct", () => {
      const stats = aggregateJevCalls(rows);

      expect(stats.calls).toBe(4);
      expect(stats.cacheHits).toBe(1);
      expect(stats.totalTokens).toBe(440);
      expect(stats.p95LatencyMs).toBe(400);
      expect(stats.meanLatencyMs).toBe(115);
    });

    it("an empty run reports zeros rather than NaN", () => {
      const stats = aggregateJevCalls([]);

      expect(stats).toEqual({
        calls: 0, cacheHits: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, p95LatencyMs: 0, meanLatencyMs: 0,
      });
      expect(stats.meanLatencyMs).toBe(0);
    });

    it("calls per turn guards against a zero denominator (the rollout gate)", () => {
      expect(callsPerTurn(rows, 4)).toBe(1);
      expect(callsPerTurn(rows, 0)).toBe(0);
      expect(callsPerTurn(rows, -3)).toBe(0);
      expect(callsPerTurn([], 10)).toBe(0);
    });
  });
});
