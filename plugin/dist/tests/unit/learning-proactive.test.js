/**
 * RF-680..RF-684 (S3) — the proactive surface becomes real.
 *
 * `consolidate.surface()` / `store.mark_surfaced()` exist and are tested, but nothing in production
 * ever called them: the same proposal would be re-derived on every run. This module is the caller's
 * gate: it takes AT MOST ONE valid proposal per session from the [LEARNING] card, validates the
 * signature (untrusted JSON input — failsafe patch P-01), de-duplicates the request in-process while
 * the persisted mark is still in flight (P-15), and knows how to spawn the marker with an argv array.
 */
import { describe, expect, it } from "vitest";
import { PROPOSAL_LABEL_MAX, buildSurfaceMarkArgs, isValidSignature, resetProactiveRequestsForTests, takeProactiveProposal, withProactiveProposal, } from "../../src/repl/learning-proactive.js";
const CARD = {
    turns: 72,
    min_samples: 20,
    detection: "open",
    clusters: 2,
    candidates: 1,
    skills: { total: 3, healthy: 2, reused: 2, created: 1 },
    last: { status: "ok", k: 2, ms: 1200 },
    top: [],
    proactive: [{ sig: "df|read", label: "df read->aggregate" }],
};
describe("proactive proposal gate (RF-680..RF-684)", () => {
    // RF-680: exactly one proposal per session, and never the same signature twice in-process.
    it("RF-680: takes the first proposal once and never re-takes it in the same process", () => {
        resetProactiveRequestsForTests();
        const first = takeProactiveProposal(CARD, { active: true });
        expect(first).toEqual({ sig: "df|read", label: "df read->aggregate" });
        expect(takeProactiveProposal(CARD, { active: true })).toBeUndefined();
        resetProactiveRequestsForTests();
        expect(takeProactiveProposal(CARD, { active: true })).toEqual({
            sig: "df|read",
            label: "df read->aggregate",
        });
    });
    // RF-681 / P-01: the signature comes from a JSON file a third party can ship. Anything that could
    // be parsed as a flag, inject a newline, or blow the argv must be refused outright.
    it("RF-681: refuses hostile or malformed signatures and never records them", () => {
        resetProactiveRequestsForTests();
        const hostile = [
            "--exec=rm -rf /",
            "--flag",
            "-x",
            "df|read\n[DUMP] injected",
            'df"|read',
            "df | read",
            "DF|READ",
            "x".repeat(200),
            "",
            "   ",
            "df|read;rm -rf /",
            "../../etc/passwd",
        ];
        for (const sig of hostile) {
            expect(isValidSignature(sig), sig).toBe(false);
            expect(takeProactiveProposal({ ...CARD, proactive: [{ sig, label: "x" }] }, { active: true })).toBeUndefined();
        }
        expect(isValidSignature("df|read")).toBe(true);
        expect(isValidSignature("polars.read+v1.2:x_y-z")).toBe(true);
        // the refusals above must not have consumed the slot for a legitimate proposal
        expect(takeProactiveProposal(CARD, { active: true })).toEqual({
            sig: "df|read",
            label: "df read->aggregate",
        });
    });
    // RF-682: the marker command is an argv ARRAY — no shell, no interpolation, one element per token.
    it("RF-682: builds an argv array with the signature as its own element", () => {
        const args = buildSurfaceMarkArgs("/tmp/project", "df|read");
        expect(Array.isArray(args)).toBe(true);
        expect(args).toEqual([
            "-m",
            "learning.consolidate",
            "--project-root",
            "/tmp/project",
            "--mark-surfaced",
            "df|read",
        ]);
        expect(args.filter((a) => a === "df|read")).toHaveLength(1);
        expect(args).not.toContain(";");
        expect(args.join(" ")).not.toMatch(/\|\|/);
    });
    // RF-683: nothing to propose (no card, empty list) and the learner OFF both mean "no mark".
    it("RF-683: proposes nothing without a card and nothing while the learner is off", () => {
        resetProactiveRequestsForTests();
        expect(takeProactiveProposal(undefined, { active: true })).toBeUndefined();
        expect(takeProactiveProposal({ ...CARD, proactive: [] }, { active: true })).toBeUndefined();
        expect(takeProactiveProposal(CARD, { active: false })).toBeUndefined();
        // the learner-off call must not have consumed the slot
        expect(takeProactiveProposal(CARD, { active: true })).toBeDefined();
    });
    // RF-684: the rendered label is always a single ASCII line, truncated — it goes into the envelope.
    it("RF-684: label falls back to the signature and stays single-line ASCII", () => {
        resetProactiveRequestsForTests();
        const noLabel = takeProactiveProposal({ ...CARD, proactive: [{ sig: "sh|run" }] }, { active: true });
        expect(noLabel?.label).toBe("sh|run");
        resetProactiveRequestsForTests();
        const longLabel = takeProactiveProposal({ ...CARD, proactive: [{ sig: "df|read", label: "x".repeat(200) + "\n[DUMP]" }] }, { active: true });
        expect((longLabel?.label ?? "").length).toBeLessThanOrEqual(48);
        expect(/^[\x20-\x7e]*$/.test(longLabel?.label ?? "")).toBe(true);
    });
});
describe("RF-CONF-13: withProactiveProposal (shared card augment)", () => {
    it("returns the card untouched when there is no proposal", () => {
        const card = { proactive: [{ sig: "a|b", label: "A" }] };
        expect(withProactiveProposal(card, undefined)).toBe(card);
        expect(withProactiveProposal(card, null)).toBe(card);
    });
    it("returns undefined when there is no card", () => {
        expect(withProactiveProposal(undefined, { sig: "a", label: "A" })).toBeUndefined();
    });
    it("appends exactly one entry without mutating the input", () => {
        const card = { proactive: [{ sig: "old", label: "OLD" }] };
        const out = withProactiveProposal(card, { sig: "new|sig", label: "NEW" });
        expect(out.proactive).toEqual([{ sig: "old", label: "OLD" }, { sig: "new|sig", label: "NEW" }]);
        expect(card.proactive).toHaveLength(1);
        expect(out).not.toBe(card);
    });
    it("falls back to the signature when the label is empty and clips to the budget", () => {
        const empty = {};
        expect(withProactiveProposal(empty, { sig: "only_sig" }).proactive[0].label).toBe("only_sig");
        const long = withProactiveProposal(empty, { sig: "s", label: "x".repeat(200) });
        expect(long.proactive[0].label.length).toBeLessThanOrEqual(PROPOSAL_LABEL_MAX);
    });
    it("keeps the label ASCII", () => {
        const empty = {};
        const out = withProactiveProposal(empty, { sig: "s", label: "olá\u0000mundo" });
        expect(out.proactive[0].label).toMatch(/^[\x20-\x7e]*$/);
    });
});
