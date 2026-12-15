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
let tmpRoot;
beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-int-"));
    fs.mkdirSync(path.join(tmpRoot, ".agent", "learning"), { recursive: true });
    // state.json with bodies_enabled=false (default)
    fs.writeFileSync(path.join(tmpRoot, ".agent", "polyrepl-state.json"), JSON.stringify({ __polyrepl_bodies_enabled__: false }, null, 2));
});
afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});
function writeRecommendations(lines) {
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
    fs.writeFileSync(path.join(tmpRoot, ".agent", "learning", "recommendations.json"), JSON.stringify(payload, null, 2));
}
function setBodiesEnabled(enabled) {
    const st = JSON.parse(fs.readFileSync(path.join(tmpRoot, ".agent", "polyrepl-state.json"), "utf-8"));
    st["__polyrepl_bodies_enabled__"] = enabled;
    fs.writeFileSync(path.join(tmpRoot, ".agent", "polyrepl-state.json"), JSON.stringify(st, null, 2));
}
function writeSituation(text) {
    fs.writeFileSync(path.join(tmpRoot, ".agent", "learning", "situation.json"), JSON.stringify({ text, ts: Date.now() / 1000 }, null, 2));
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
    it("renders clean (letter + text) when __polyrepl_bodies_enabled__=false (rollback path)", async () => {
        setBodiesEnabled(false);
        writeRecommendations([
            { rank: 1, score: 0.9, freq: 3, action_id: "1", text: "fetch CSV payments" },
        ]);
        const { buildRecommendedActionsBody } = await import("../../src/repl/learning-v3");
        const body = buildRecommendedActionsBody(tmpRoot);
        expect(body).toBeDefined();
        // New format: "a) fetch CSV payments" (no "1." prefix, no trailing (score x N))
        expect(body).toMatch(/a\) Score: 0\.9 \| Throughput: 0 B\/s -> fetch CSV payments/);
        // No per-line metadata, no preamble
        expect(body).not.toMatch(/Similar situation/);
        // Score leads each item; frequency is not rendered
        expect(body).toContain("Score: 0.9 | Throughput: 0 B/s ->");
        expect(body).not.toMatch(/\d+(\.\d)?\/\d+/);
    });
    it("renders the decompressed body with no preamble when bodies_enabled=true AND body_zstd_b64 present", async () => {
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
        // No preamble (G3 removed both "Similar situation in the past" and "Situacao parecida antes")
        expect(body).not.toMatch(/Similar situation in the past/);
        expect(body).not.toMatch(/Situacao parecida antes/);
        // Decompressed body appears verbatim (no 160-char truncation)
        // Match the original via a sanitised, plain-text substring (no regex needed)
        expect(body).toContain("fillna status_pagamento before groupby");
        // Letter prefix + text
        expect(body).toMatch(/a\) /);
        // Score leads the item
        expect(body).toContain("Score: 0.9 | Throughput: 0 B/s ->");
        expect(body).not.toMatch(/\d+(\.\d)?\/\d+/);
    });
    it("falls back to text (no preamble) when body_zstd_b64 absent even with bodies_enabled=true", async () => {
        setBodiesEnabled(true);
        writeSituation("env: fallback test");
        writeRecommendations([
            { rank: 1, score: 0.5, freq: 1, action_id: "1", text: "fallback narrative" },
        ]);
        const { buildRecommendedActionsBody } = await import("../../src/repl/learning-v3");
        const body = buildRecommendedActionsBody(tmpRoot);
        expect(body).toBeDefined();
        // No preamble
        expect(body).not.toMatch(/Similar situation in the past/);
        expect(body).toMatch(/a\) Score: 0\.5 \| Throughput: 0 B\/s -> fallback narrative/);
        expect(body).not.toContain("scores:");
    });
});
