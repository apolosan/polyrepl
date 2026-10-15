/**
 * tests/integration/clm/clm-status-metrics.test.ts
 *
 * RF-CLM-STATUS-METRICS-01..07: the CLM status surface (renderer + panel) MUST
 * surface the live metrics the user expects from a context-management module:
 *
 *   - managed tokens (estimated tokens across the body of every block; the byte
 *     total remains available in the DTO as `managedBytes`)
 *   - injected tokens (estimated tokens of `snapshot.text` — the rendered
 *     document the LLM actually receives through the mirror)
 *   - protected blocks count
 *   - roles breakdown (a compact `user:1, assistant:3, tool:1` shape)
 *   - pending edits count (already existed; parity guard)
 *
 * Bodies are NEVER included in the rendered output (only the BYTES COUNT) so the
 * security contract RF-CLM-STATUS-04 (R7) holds: secret redaction is bypassed by
 * metadata-only totals.
 *
 * File created NEW — no existing test is modified (Restriction 15).
 */
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  summarizeClmState,
  type ClmStatusInput,
} from "../../../src/clm/status-summary.js";
import type { ContextDocumentSnapshot } from "../../../src/clm/types.js";
import { computeClmMetrics } from "../../../src/clm/metrics.js";

function makeBlock(index: number, role: string, body: string, protected_ = false): unknown {
  return {
    index,
    id: `b-${index}-${role}`,
    role,
    protected: protected_,
    header: `[${index}] ${role}`,
    body,
    source: { role, content: body },
  };
}

function makeSnapshot(blocks: unknown[], revision = 1): ContextDocumentSnapshot {
  return {
    version: 1,
    revision,
    baselineDigest: `doc:test:${revision}`,
    documentId: `doc:test:${revision}`,
    stableDocument: true,
    text: "[[LIVE_CONTEXT]]\n" + (blocks as Array<{ header: string; body: string }>)
      .map((b) => `${b.header}\n${b.body}`).join("\n\n") + "\n[[/LIVE_CONTEXT]]",
    messages: [],
    blocks: blocks as ContextDocumentSnapshot["blocks"],
  };
}

const baseInput = (over?: Partial<ClmStatusInput>): ClmStatusInput => ({
  mode: "on",
  sessionId: "sess-1",
  ...over,
});

describe("clm/metrics (RF-CLM-STATUS-METRICS-01..07)", () => {
  it("RF-CLM-STATUS-METRICS-01: computeClmMetrics returns managedBytes = sum of block body bytes", () => {
    const snap = makeSnapshot([
      makeBlock(0, "user", "abc", true),
      makeBlock(1, "assistant", "abcdefgh", false),
      makeBlock(2, "tool", "abcde", false),
    ]);
    const m = computeClmMetrics(snap);
    // 3 + 8 + 5 = 16 bytes (ASCII, no multibyte).
    expect(m.managedBytes).toBe(16);
  });

  it("RF-CLM-STATUS-METRICS-02: computeClmMetrics returns injectedBytes = snapshot.text byte length", () => {
    const snap = makeSnapshot([
      makeBlock(0, "user", "abc", true),
    ]);
    const m = computeClmMetrics(snap);
    expect(m.injectedBytes).toBe(Buffer.byteLength(snap.text, "utf8"));
  });

  it("RF-CLM-STATUS-METRICS-03: computeClmMetrics counts protected blocks", () => {
    const snap = makeSnapshot([
      makeBlock(0, "user", "x", true),
      makeBlock(1, "assistant", "y", false),
      makeBlock(2, "user", "z", true),
    ]);
    const m = computeClmMetrics(snap);
    expect(m.protectedBlocks).toBe(2);
  });

  it("RF-CLM-STATUS-METRICS-04: computeClmMetrics produces a roles breakdown by count", () => {
    const snap = makeSnapshot([
      makeBlock(0, "user", "x", true),
      makeBlock(1, "assistant", "y", false),
      makeBlock(2, "assistant", "z", false),
      makeBlock(3, "tool", "w", false),
    ]);
    const m = computeClmMetrics(snap);
    expect(m.rolesBreakdown).toEqual({ user: 1, assistant: 2, tool: 1 });
  });

  it("RF-CLM-STATUS-METRICS-05: computeClmMetrics on undefined returns zeros (defensive)", () => {
    const m = computeClmMetrics(undefined);
    expect(m.managedBytes).toBe(0);
    expect(m.injectedBytes).toBe(0);
    expect(m.protectedBlocks).toBe(0);
    expect(m.rolesBreakdown).toEqual({});
  });
});

describe("clm/status-summary integrates metrics (RF-CLM-STATUS-METRICS-06/07)", () => {
  it("RF-CLM-STATUS-METRICS-06: summary renders managed + injected + roles when a snapshot is present", () => {
    const snap = makeSnapshot([
      makeBlock(0, "user", "abc", true),
      makeBlock(1, "assistant", "abcdefgh", false),
    ]);
    const out = summarizeClmState(baseInput({ snapshot: snap }));
    // The managed-token / injected-token / roles breakdown lines must appear.
    // "abc" (3 chars) + "abcdefgh" (8 chars) = 11 chars -> ceil(11/4) = 3 tokens;
    // the raw byte count stays available in the machine-readable DTO.
    expect(out.text, "managed size '3 tok' must surface in the text summary").toMatch(/managed=3\s*tok/);
    expect(out.text, "injected tokens line must surface").toMatch(/injected=[^\n]*tok/);
    expect(out.text, "roles breakdown must surface").toMatch(/(user|assistant)/);
    // Details object must carry the numeric metrics as a machine-readable DTO.
    expect(out.details).toMatchObject({
      managedBytes: 11,
      managedTokens: 3,
      protectedBlocks: 1,
    });
    expect(out.details.rolesBreakdown).toMatchObject({ user: 1, assistant: 1 });
  });

  it("RF-CLM-STATUS-METRICS-07: summary NEVER includes raw block bodies (R7 parity with the pre-existing contract)", () => {
    const snap = makeSnapshot([
      makeBlock(0, "user", "SECRET_USER_BODY_should_not_leak", true),
      makeBlock(1, "assistant", "SECRET_ASSISTANT_BODY_should_not_leak", false),
    ]);
    const out = summarizeClmState(baseInput({ snapshot: snap, mode: "debug" }));
    expect(out.text).not.toContain("SECRET_USER_BODY_should_not_leak");
    expect(out.text).not.toContain("SECRET_ASSISTANT_BODY_should_not_leak");
  });
});