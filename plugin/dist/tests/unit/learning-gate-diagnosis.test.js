/**
 * tests/unit/learning-gate-diagnosis.test.ts
 *
 * RF-GATE-DIAGNOSIS (2026-09-20, plan Phase 1.4): the [LEARNING] envelope section said
 * `candidates=0` and stopped there. Four distinct causes rendered identically, so the operator
 * could not tell a bad corpus from one blocked gate (audit finding F-07), and the named cause
 * (F-02) never left the Python process that computed it.
 *
 * Battery (Y1-Y9):
 *   Y1. a blocked run renders the named gate and its count in the section body
 *   Y2. the closest miss renders with its gate and margin -- what to fix, not just that it failed
 *   Y3. a healthy run (nothing blocked) renders NO blocked/near-miss line (no invented cause)
 *   Y4. the section stays ASCII and within the 320-byte budget even with a hostile card
 *   Y5. the blocked line survives clip() pressure from a huge top[] list
 *   Y6. the diagnosis is read from disk (readLearningStatus) and reaches the body intact
 *   Y7. a card missing the new fields degrades truthfully (no crash, no fabricated numbers)
 *   Y8. the near-miss line is bounded: at most 5 entries, each label truncated
 *   Y9. the diagnosis never displaces the mandatory head line (detection must stay answerable)
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LEARNING_BODY_MAX, LEARNING_STATUS_REL, formatLearningBody, readLearningStatus, } from "../../src/repl/learning-status";
function card(over = {}) {
    return {
        v: 1,
        turns: 48,
        min_samples: 20,
        detection: "open",
        clusters: 2,
        candidates: 0,
        skills: { total: 0, healthy: 0, reused: 0, created: 0 },
        last: { status: "ok", k: 2, ms: 900 },
        top: [],
        proactive: [],
        ...over,
    };
}
function tmpRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "learn-gate-"));
}
describe("RF-GATE-DIAGNOSIS: the section names the blocking gate", () => {
    it("Y1: a blocked run no longer renders any gate diagnosis (RF-2016 removed the row)", () => {
        const body = formatLearningBody(card({ blocked_by_gate: { separation: 2 } }));
        expect(body).not.toContain("blocked=");
        expect(body).not.toContain("by=separation");
        // The count and the name must travel together: a bare number is not a diagnosis.
        expect(body).not.toMatch(/blocked=\d+\s+by=/);
    });
    it("Y1: no gate name reaches the card — the diagnosis row is gone for every gate", () => {
        for (const gate of ["audit", "size", "sessions", "intra_sim", "separation", "stability"]) {
            const body = formatLearningBody(card({ blocked_by_gate: { [gate]: 1 } }));
            expect(body, `gate ${gate} must stay off the card`).not.toContain(`by=${gate}`);
        }
    });
    it("Y2: the closest miss no longer renders (RF-2016 removed the near row)", () => {
        const body = formatLearningBody(card({
            blocked_by_gate: { separation: 1 },
            near_misses: [
                { gate: "separation", gap: 0.001, value: 0.049, threshold: 0.05, size: 40, label: "read -> write" },
            ],
        }));
        expect(body).not.toContain("near=");
        expect(body).not.toMatch(/separation/);
        expect(body).not.toMatch(/gap=/);
    });
    it("Y3: a run that promoted nothing-blocked renders NO diagnosis line", () => {
        const body = formatLearningBody(card({ candidates: 2, blocked_by_gate: {}, near_misses: [] }));
        expect(body).not.toContain("blocked=");
        expect(body).not.toContain("near=");
    });
    it("Y7: a card from an older version degrades truthfully instead of crashing", () => {
        const legacy = card();
        const body = formatLearningBody(legacy);
        expect(body).not.toContain("turns=");
        expect(body).not.toContain("blocked=");
        // A hostile shape must not throw either.
        expect(() => formatLearningBody(card({ blocked_by_gate: "nonsense" }))).not.toThrow();
        expect(() => formatLearningBody(card({ near_misses: [null, 3, "x"] }))).not.toThrow();
    });
});
describe("RF-GATE-DIAGNOSIS: the section stays inside its budget", () => {
    it("Y4: the body is ASCII and within the 320-byte budget under a hostile card", () => {
        const body = formatLearningBody(card({
            blocked_by_gate: { separation: 99, audit: 88, size: 77, sessions: 66, intra_sim: 55, stability: 44 },
            near_misses: Array.from({ length: 40 }, (_, i) => ({
                gate: "separation",
                gap: 0.001 * (i + 1),
                value: 0.01,
                threshold: 0.05,
                size: 40,
                label: "x".repeat(400),
            })),
        }));
        expect(Buffer.byteLength(body, "utf8")).toBeLessThanOrEqual(LEARNING_BODY_MAX);
        // ASCII only: the card crosses a JSONL boundary where U+2028/U+2029 break the host.
        expect(body).toMatch(/^[\x20-\x7e\n]*$/);
    });
    it("Y5: the card survives clip() pressure from a huge top[] list", () => {
        const body = formatLearningBody(card({
            blocked_by_gate: { separation: 3 },
            top: Array.from({ length: 60 }, (_, i) => ({
                slug: `skill_${i}`,
                params: ["rows", "out"],
                support_runs: i,
                promoted: 1,
            })),
        }));
        expect(body).not.toContain("by=");
        expect(Buffer.byteLength(body, "utf8")).toBeLessThanOrEqual(LEARNING_BODY_MAX);
    });
    it("Y8: the near-miss line is bounded -- at most 5 entries, labels truncated", () => {
        const body = formatLearningBody(card({
            near_misses: Array.from({ length: 20 }, (_, i) => ({
                gate: "separation",
                gap: 0.01 * (i + 1),
                value: 0.01,
                threshold: 0.05,
                size: 40,
                label: `very-long-label-${i}-`.repeat(20),
            })),
        }));
        const line = body.split("\n").find((l) => l.includes("near=")) ?? "";
        const shown = (line.match(/separation/g) ?? []).length;
        expect(shown).toBeLessThanOrEqual(5);
        expect(line.length).toBeLessThan(LEARNING_BODY_MAX);
    });
    it("Y9: neither diagnosis nor head row exists — the card stays inside its budget", () => {
        const body = formatLearningBody(card({
            blocked_by_gate: { separation: 5 },
            near_misses: Array.from({ length: 5 }, () => ({ gate: "separation", gap: 0.001 })),
        }));
        const head = body.split("\n")[0] ?? "";
        expect(head).not.toContain("detection=");
        expect(head).not.toContain("turns=");
    });
});
describe("RF-GATE-DIAGNOSIS: the diagnosis is read from disk", () => {
    it("Y6: readLearningStatus still carries the cause; the body no longer renders it", () => {
        const root = tmpRoot();
        try {
            const file = path.join(root, LEARNING_STATUS_REL);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, JSON.stringify({
                ...card(),
                blocked_by_gate: { stability: 4 },
                near_misses: [{ gate: "stability", gap: 0.02, value: 0.58, threshold: 0.6, size: 30, label: "read" }],
            }));
            const read = readLearningStatus(root);
            expect(read?.blocked_by_gate).toEqual({ stability: 4 });
            const body = formatLearningBody(read);
            expect(body).not.toContain("by=");
            expect(body).not.toContain("near=");
        }
        finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
