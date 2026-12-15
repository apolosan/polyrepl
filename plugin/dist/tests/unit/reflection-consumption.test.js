// tests/unit/reflection-consumption.test.ts
//
// RF-170: agent consumes [REFLECTION] prose from polyrepl — considers ALL
// subsections and specifically attends to [reinforcement] as the optimization
// target. Score scale: -10..+10. Next action aims to push score toward +10.
//
// Canonical sub-section order (RF-172 — user decision 2026-08-29, supersedes
// the RF-170.canon axis order):
//   1. [what]      2. [who]      3. [when]     4. [where]
//   5. [why]       6. [how]      7. [how_much] 8. [simplify]
//   9. [prohibition] 10. [reinforcement]
//
// Uniqueness invariant (RF-170.unique): every subsection MUST appear at most
// once in the prose; repeats of the same subsection marker are dropped
// (first occurrence wins, parser does NOT throw).
//
// Type-safety (RF-170.types): the plan is constructed via
//   `... as const satisfies NextActionPlan`
// so priority and riskLevel keep their literal union types and
// `consideredSubsections` is typed `readonly SubsectionKey[]`.
import { describe, expect, expectTypeOf, it } from "vitest";
import { consumeReflection, } from "../../src/repl/consume-reflection.js";
// Build a controlled [REFLECTION] prose from optional fields. Each non-empty
// field emits exactly one numbered line tagged with the canonical subsection
// marker. The order of emission mirrors the canonical order (RF-170.canon).
// Multiple items under the same subsection are joined with "; " so the
// resulting prose still has at most one line per key (RF-170.unique).
function makeReflection(opts) {
    const lines = [];
    lines.push("[REFLECTION] action: lua script -> ok . 100B (50ms)");
    lines.push("analysis:");
    if (opts.reinforcementScore !== null) {
        const sign = opts.reinforcementScore >= 0 ? "+" : "";
        lines.push("1. [reinforcement] [score: " +
            sign +
            opts.reinforcementScore +
            "] grounded statement.");
    }
    for (const w of opts.what ?? [])
        lines.push("2. [what] " + w);
    for (const w of opts.who ?? [])
        lines.push("3. [who] " + w);
    for (const w of opts.when ?? [])
        lines.push("4. [when] " + w);
    for (const w of opts.where ?? [])
        lines.push("5. [where] " + w);
    for (const w of opts.why ?? [])
        lines.push("6. [why] " + w);
    for (const w of opts.how ?? [])
        lines.push("7. [how] " + w);
    for (const w of opts.howMuch ?? [])
        lines.push("8. [how_much] " + w);
    for (const s of opts.simplify ?? [])
        lines.push("9. [simplify] " + s);
    for (const p of opts.prohibition ?? [])
        lines.push("10. [prohibition] " + p);
    return { raw: lines.join("\n"), score: opts.reinforcementScore };
}
function planFor(score) {
    return consumeReflection(makeReflection({ reinforcementScore: score }));
}
describe("RF-170: agent consumes [REFLECTION] prose and maximizes [reinforcement] score", () => {
    describe("score band -10..0 (failed/regression)", () => {
        it("RF-170.a: score -3 -> restore priority; first step targets the named failure", () => {
            const r = makeReflection({
                reinforcementScore: -3,
                why: ["RF-03 broke: AGENT_STATE.total mismatch"],
            });
            const plan = consumeReflection(r);
            expect(plan.priority).toBe("restore");
            expect(plan.firstStep).toMatch(/RF-03|restore|fix/i);
            expect(plan.deferNonEssential).toBe(true);
        });
        it("RF-170.b: score 0 (boundary of failure band) -> restore priority", () => {
            const r = makeReflection({ reinforcementScore: 0 });
            const plan = consumeReflection(r);
            expect(plan.priority).toBe("restore");
        });
        it("RF-170.c: score -10 (extreme regression) -> restore with high risk level", () => {
            const r = makeReflection({ reinforcementScore: -10 });
            const plan = consumeReflection(r);
            expect(plan.priority).toBe("restore");
            expect(plan.riskLevel).toBe("high");
        });
    });
    describe("score band +1..+6 (partial -> close gaps)", () => {
        it("RF-170.d: score +4 -> close-gaps; the single [what] line carries every named gap", () => {
            // RF-170.unique: a subsection appears at most once. The single [what]
            // line below lists every gap the agent must close; the parser must
            // surface that exact body so the agent can act on each one.
            const r = makeReflection({
                reinforcementScore: +4,
                what: [
                    "tests/unit/x.test.ts failed (RF-03 not covered); lint: 1 warning unused-import in src/foo.ts",
                ],
            });
            const plan = consumeReflection(r);
            expect(plan.priority).toBe("close-gaps");
            const joined = plan.what.join("\n");
            expect(joined).toMatch(/RF-03/);
            expect(joined).toMatch(/lint/);
            expect(plan.commitAllowed).toBe(false);
        });
        it("RF-170.e: score +1 (lowest positive) -> close-gaps; commit still disallowed", () => {
            const r = makeReflection({ reinforcementScore: +1 });
            const plan = consumeReflection(r);
            expect(plan.priority).toBe("close-gaps");
            expect(plan.commitAllowed).toBe(false);
        });
    });
    describe("score band +7..+8 (good -> surgical fix)", () => {
        it("RF-170.f: score +7 -> surgical-fix; commit allowed; risk minimal", () => {
            const r = makeReflection({
                reinforcementScore: +7,
                what: ["1 lint warning remains in src/bar.ts"],
            });
            const plan = consumeReflection(r);
            expect(plan.priority).toBe("surgical-fix");
            expect(plan.commitAllowed).toBe(true);
            expect(plan.riskLevel).toBe("minimal");
        });
        it("RF-170.g: score +8 -> surgical-fix (boundary of good band)", () => {
            const r = makeReflection({ reinforcementScore: +8 });
            const plan = consumeReflection(r);
            expect(plan.priority).toBe("surgical-fix");
            expect(plan.commitAllowed).toBe(true);
        });
    });
    describe("score band +9..+10 (excellent/cap -> conserve)", () => {
        it("RF-170.h: score +9 -> conserve; commit recommended, no risky changes", () => {
            const r = makeReflection({ reinforcementScore: +9 });
            const plan = consumeReflection(r);
            expect(plan.priority).toBe("conserve");
            expect(plan.commitRecommended).toBe(true);
            expect(plan.riskLevel).toBe("minimal");
        });
        it("RF-170.i: score +10 -> lock-in; no further improvement possible", () => {
            const r = makeReflection({ reinforcementScore: +10 });
            const plan = consumeReflection(r);
            expect(plan.priority).toBe("lock-in");
            expect(plan.commitRecommended).toBe(true);
        });
    });
    describe("policy: ALL subsections considered (not only [reinforcement])", () => {
        it("RF-170.j: every present subsection is reflected in consideredSubsections", () => {
            const r = makeReflection({
                reinforcementScore: +5,
                what: ["missing test for RF-22"],
                prohibition: ["don't add dependency foo"],
                simplify: ["drop unused helper bar"],
            });
            const plan = consumeReflection(r);
            expect(plan.consideredSubsections).toContain("reinforcement");
            expect(plan.consideredSubsections).toContain("what");
            expect(plan.consideredSubsections).toContain("prohibition");
            expect(plan.consideredSubsections).toContain("simplify");
        });
        it("RF-170.k: prohibitions are surfaced; the agent must NOT take forbidden actions", () => {
            // RF-170.unique: a single [prohibition] line carries every forbidden
            // action the agent must avoid.
            const r = makeReflection({
                reinforcementScore: +5,
                prohibition: ["never run rm -rf; never commit secrets"],
            });
            const plan = consumeReflection(r);
            const joined = plan.prohibitions.join("\n");
            expect(joined).toMatch(/never run rm -rf/);
            expect(joined).toMatch(/never commit secrets/);
        });
        it("RF-170.l: simplify hints are surfaced; agent should prefer simpler path", () => {
            const r = makeReflection({
                reinforcementScore: +5,
                simplify: ["drop unused helper bar"],
            });
            const plan = consumeReflection(r);
            expect(plan.simplifyHints).toContain("drop unused helper bar");
        });
    });
    describe("differential: same prose shape, different scores -> different plans", () => {
        it("RF-170.m: priorities are monotonically ordered across score bands", () => {
            const scores = [-5, 0, +4, +7, +8, +9, +10];
            const plans = scores.map((s) => consumeReflection(makeReflection({ reinforcementScore: s })));
            const priorities = plans.map((p) => p.priority);
            const expected = [
                "restore",
                "restore",
                "close-gaps",
                "surgical-fix",
                "surgical-fix",
                "conserve",
                "lock-in",
            ];
            expect(priorities).toEqual(expected);
        });
        it("RF-170.n: commitAllowed is false below +7 and true at +7+", () => {
            const plans = [-5, 0, +4, +6, +7, +9, +10].map((s) => consumeReflection(makeReflection({ reinforcementScore: s })));
            for (let i = 0; i < 4; i++) {
                expect(plans[i].commitAllowed).toBe(false);
            }
            expect(plans[4].commitAllowed).toBe(true);
            expect(plans[5].commitAllowed).toBe(true);
            expect(plans[6].commitAllowed).toBe(true);
        });
        it("RF-170.o: lower score implies deferNonEssential is true", () => {
            const plans = [-5, +4, +9].map((s) => consumeReflection(makeReflection({ reinforcementScore: s })));
            expect(plans[0].deferNonEssential).toBe(true);
            expect(plans[1].deferNonEssential).toBe(false);
            expect(plans[2].deferNonEssential).toBe(false);
        });
    });
    describe("robustness: malformed or missing [reinforcement] does not break the agent", () => {
        it("RF-170.p: missing [reinforcement] (score=null) -> fallback plan; never throws", () => {
            const r = {
                raw: "[REFLECTION] action: lua script -> ok . 100B (50ms)\nanalysis:\n1. [what] something happened",
                score: null,
            };
            const plan = consumeReflection(r);
            expect(plan.priority).toBeDefined();
            expect(plan.consideredSubsections).toContain("what");
        });
        it("RF-170.q: score out of band (>+10 or <-10) is clamped; agent does not crash", () => {
            expect(planFor(999).priority).toBeDefined();
            expect(planFor(-999).priority).toBeDefined();
            expect(planFor(999).priority).toBe("lock-in");
            expect(planFor(-999).priority).toBe("restore");
        });
        it("RF-170.r: empty raw prose -> defined plan (no throw)", () => {
            const r = { raw: "", score: null };
            const plan = consumeReflection(r);
            expect(plan.priority).toBeDefined();
        });
    });
});
// ---------------------------------------------------------------------------
// RF-170.canon: canonical sub-section order
// ---------------------------------------------------------------------------
describe("RF-170.canon: [REFLECTION] sub-sections follow the canonical order", () => {
    const CANONICAL_ORDER = [
        "what",
        "who",
        "when",
        "where",
        "why",
        "how",
        "how_much",
        "simplify",
        "prohibition",
        "reinforcement",
    ];
    it("RF-170.canon.1: consideredSubsections lists ONLY canonical keys", () => {
        const r = makeReflection({
            reinforcementScore: +5,
            what: ["w"],
            why: ["y"],
            where: ["wh"],
            when: ["wn"],
            who: ["o"],
            how: ["m"],
            howMuch: ["hm"],
            simplify: ["s"],
            prohibition: ["p"],
        });
        const plan = consumeReflection(r);
        for (const key of plan.consideredSubsections) {
            expect(CANONICAL_ORDER).toContain(key);
        }
    });
    it("RF-170.canon.2: when every key is present, order matches CANONICAL_ORDER exactly", () => {
        const r = makeReflection({
            reinforcementScore: +5,
            what: ["w"],
            why: ["y"],
            where: ["wh"],
            when: ["wn"],
            who: ["o"],
            how: ["m"],
            howMuch: ["hm"],
            simplify: ["s"],
            prohibition: ["p"],
        });
        const plan = consumeReflection(r);
        expect(plan.consideredSubsections).toEqual([...CANONICAL_ORDER]);
    });
    it("RF-170.canon.3: when a subset is present, the order still follows CANONICAL_ORDER", () => {
        // Prose emits prohibition first then what; consumer must still reorder
        // to canonical what, ..., prohibition.
        const r = {
            raw: [
                "[REFLECTION] action: lua script -> ok . 100B (50ms)",
                "analysis:",
                "1. [prohibition] never rm -rf",
                "2. [what] something failed",
            ].join("\n"),
            score: 5,
        };
        const plan = consumeReflection(r);
        expect(plan.consideredSubsections).toEqual(["what", "prohibition"]);
    });
});
// ---------------------------------------------------------------------------
// RF-170.unique: each subsection appears at most once
// ---------------------------------------------------------------------------
describe("RF-170.unique: each [REFLECTION] sub-section appears at most once", () => {
    it("RF-170.unique.1: duplicate [what] lines collapse to a single entry", () => {
        const r = {
            raw: [
                "[REFLECTION] action: lua script -> ok . 100B (50ms)",
                "analysis:",
                "1. [what] first statement",
                "2. [what] duplicate statement that must be ignored",
            ].join("\n"),
            score: 5,
        };
        const plan = consumeReflection(r);
        expect(plan.what).toEqual(["first statement"]);
        expect(plan.consideredSubsections.filter((k) => k === "what")).toEqual(["what"]);
    });
    it("RF-170.unique.2: duplicate [reinforcement] lines are deduplicated", () => {
        const r = {
            raw: [
                "[REFLECTION] action: lua script -> ok . 100B (50ms)",
                "analysis:",
                "1. [reinforcement] [score: +5] first",
                "2. [reinforcement] [score: +9] second (must be ignored)",
            ].join("\n"),
            score: 5,
        };
        const plan = consumeReflection(r);
        // First score wins (score comes from the prose.score field, not from prose.raw)
        expect(plan.priority).toBe("close-gaps");
        expect(plan.consideredSubsections.filter((k) => k === "reinforcement")).toEqual(["reinforcement"]);
    });
    it("RF-170.unique.3: every subsection key appears at most once in consideredSubsections", () => {
        const r = {
            raw: [
                "[REFLECTION] action: lua script -> ok . 100B (50ms)",
                "analysis:",
                "1. [what] a",
                "2. [what] b",
                "3. [prohibition] x",
                "4. [prohibition] y",
                "5. [prohibition] z",
                "6. [simplify] s1",
                "7. [simplify] s2",
            ].join("\n"),
            score: 5,
        };
        const plan = consumeReflection(r);
        const counts = new Map();
        for (const k of plan.consideredSubsections)
            counts.set(k, (counts.get(k) ?? 0) + 1);
        for (const [, n] of counts)
            expect(n).toBe(1);
    });
    it("RF-170.unique.4: malformed extra [reinforcement] line at end is dropped, plan unchanged", () => {
        const r = {
            raw: [
                "[REFLECTION] action: lua script -> ok . 100B (50ms)",
                "analysis:",
                "1. [reinforcement] [score: +7] the real one",
                "2. [what] something",
                "3. [reinforcement] [score: +2] stray duplicate",
            ].join("\n"),
            score: 7,
        };
        const plan = consumeReflection(r);
        expect(plan.priority).toBe("surgical-fix");
        expect(plan.consideredSubsections).toEqual(["what", "reinforcement"]);
    });
});
// ---------------------------------------------------------------------------
// RF-170.new-keys: every new subsection key is recognized
// ---------------------------------------------------------------------------
describe("RF-170.new-keys: every canonical subsection key is recognized", () => {
    for (const key of [
        "what",
        "why",
        "where",
        "when",
        "who",
        "how",
        "how_much",
        "simplify",
        "prohibition",
        "reinforcement",
    ]) {
        it(`RF-170.new-keys.${key}: a single [${key}] line populates plan.consideredSubsections`, () => {
            const r = {
                raw: `[REFLECTION] action: lua script -> ok . 100B (50ms)\nanalysis:\n1. [${key}] sample text`,
                score: 0,
            };
            const plan = consumeReflection(r);
            expect(plan.consideredSubsections).toContain(key);
        });
    }
    it("RF-170.new-keys.why-field: [why] lines are exposed in plan.why", () => {
        const r = makeReflection({ reinforcementScore: 5, why: ["the cause"] });
        const plan = consumeReflection(r);
        expect(plan.why).toEqual(["the cause"]);
    });
    it("RF-170.new-keys.where-field: [where] lines are exposed in plan.where", () => {
        const r = makeReflection({ reinforcementScore: 5, where: ["src/foo.ts:42"] });
        const plan = consumeReflection(r);
        expect(plan.where).toEqual(["src/foo.ts:42"]);
    });
    it("RF-170.new-keys.when-field: [when] lines are exposed in plan.when", () => {
        const r = makeReflection({ reinforcementScore: 5, when: ["after second turn"] });
        const plan = consumeReflection(r);
        expect(plan.when).toEqual(["after second turn"]);
    });
    it("RF-170.new-keys.who-field: [who] lines are exposed in plan.who", () => {
        const r = makeReflection({ reinforcementScore: 5, who: ["the orchestrator"] });
        const plan = consumeReflection(r);
        expect(plan.who).toEqual(["the orchestrator"]);
    });
    it("RF-170.new-keys.how-field: [how] lines are exposed in plan.how", () => {
        const r = makeReflection({ reinforcementScore: 5, how: ["via a temp table"] });
        const plan = consumeReflection(r);
        expect(plan.how).toEqual(["via a temp table"]);
    });
    it("RF-170.new-keys.howMuch-field: [how_much] lines are exposed in plan.howMuch", () => {
        const r = makeReflection({ reinforcementScore: 5, howMuch: ["3 calls, 80ms"] });
        const plan = consumeReflection(r);
        expect(plan.howMuch).toEqual(["3 calls, 80ms"]);
    });
});
// ---------------------------------------------------------------------------
// RF-170.types: `as const satisfies NextActionPlan` literal types
// ---------------------------------------------------------------------------
describe("RF-170.types: plan literal types come from `as const satisfies NextActionPlan`", () => {
    it("RF-170.types.1: plan.priority is the literal Priority union (not widened to string)", () => {
        const plan = planFor(+7);
        expectTypeOf(plan.priority).toEqualTypeOf();
    });
    it("RF-170.types.2: plan.riskLevel is the literal RiskLevel union", () => {
        const plan = planFor(+9);
        expectTypeOf(plan.riskLevel).toEqualTypeOf();
    });
    it("RF-170.types.3: plan satisfies NextActionPlan (assignable without widening)", () => {
        const plan = planFor(+5);
        expect(plan).toBeDefined();
        expect(plan.priority).toBeTypeOf("string");
    });
});
