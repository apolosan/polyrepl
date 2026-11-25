/**
 * RF-OS-01..08 / RNF-OS-01..03: the "Overall Score" of every [RECOMMENDED_ACTIONS] item.
 *
 * User request (2026-11-24): each recommendation shows Score | Throughput | Similarity | Overall
 * Score, with OS = Sc * log(T) * Si^2 (T in B/s), regardless of the strict-follow mode.
 * Decisions: log = natural log; T below 1 B/s is clamped to 1 (OS = 0, never a sign flip);
 * a legacy item without throughput or similarity omits that field and OS (never NaN).
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildRecommendedActionsBody, computeOverallScore, computeThroughputBps, formatThroughput,
  runRecordTurnCli, type LearnerExecute,
} from "../../src/repl/learning-v3.js";
import { resetLiveLocaleForTests, setLiveLocaleForTests } from "../../src/i18n/index.js";
import { enUs } from "../../src/i18n/catalogs/en-us.js";
import { ptBr } from "../../src/i18n/catalogs/pt-br.js";

const REC = path.join(".agent", "learning", "recommendations.json");
const STATE = path.join(".agent", "polyrepl-state.json");

function write(root: string, rel: string, value: unknown): void {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(value));
}
const items = (body: string): string[] => body.split("\n").filter((l) => /^[a-j]\) /.test(l));

describe("RF-OS-01 computeOverallScore: OS = Sc * (ln(T + 1) + 1) * Si^2", () => {
  it.each([
    [8, 59 * 1024, 0.5474, 8 * (Math.log(59 * 1024 + 1) + 1) * 0.5474 ** 2],
    [-7, 101.3 * 1024, 0.506, -7 * (Math.log(101.3 * 1024 + 1) + 1) * 0.506 ** 2],
    [10, 90, 0.4711, 10 * (Math.log(91) + 1) * 0.4711 ** 2],
    [0, 5000, 0.9, 0],
    [5, 1000, 0, 0],
  ])("Sc=%s T=%s Si=%s -> %s", (sc, t, si, expected) => {
    expect(computeOverallScore(sc, t, si)).toBeCloseTo(expected, 10);
  });

  it("RF-OS-13: legacy T = 0 reduces to Sc * Si^2", () => {
    expect(computeOverallScore(8, 0, 0.5)).toBeCloseTo(2, 12);
  });

  it("RF-OS-01: a negative score stays negative (sign never flipped)", () => {
    expect(computeOverallScore(-7, 4096, 0.8)).toBeLessThan(0);
  });

  it("RF-OS-02: a slower strategy never outranks a faster one at equal Sc and Si", () => {
    expect(computeOverallScore(9, 10, 0.9)!).toBeLessThan(computeOverallScore(9, 10_000, 0.9)!);
  });

  it.each([[Number.NaN], [Number.POSITIVE_INFINITY], [-5]])(
    "RNF-OS-01: non-finite or negative throughput %s yields undefined, never NaN", (t) => {
      expect(computeOverallScore(9, t, 0.9)).toBeUndefined();
    });

  it.each([[Number.NaN], [-0.1], [1.0001]])("RNF-OS-01: similarity %s outside [0,1] yields undefined", (si) => {
    expect(computeOverallScore(9, 1000, si)).toBeUndefined();
  });
});

describe("RF-OS-03 formatThroughput: B/s with 1024-based units", () => {
  it.each([
    [90, "90 B/s"], [0, "0 B/s"], [1023.4, "1023 B/s"], [1024, "1 KB/s"], [59 * 1024, "59 KB/s"],
    [101.3 * 1024, "101.3 KB/s"], [5 * 1024 ** 2, "5 MB/s"], [2.5 * 1024 ** 3, "2.5 GB/s"],
  ])("%s B/s -> %s", (bps, text) => {
    expect(formatThroughput(bps)).toBe(text);
  });
});

describe("RF-OS-04 computeThroughputBps: processed bytes per second of the turn", () => {
  it("RF-OS-04: bytes / seconds", () => expect(computeThroughputBps(3000, 1500)).toBe(2000));
  it("RNF-OS-02: a 0 ms turn never divides by zero (floor of 1 ms)", () => {
    expect(computeThroughputBps(10, 0)).toBe(10_000);
  });
  it.each([[Number.NaN, 5], [5, Number.NaN], [-1, 5], [5, -1]])(
    "RNF-OS-02: invalid input (%s B, %s ms) yields undefined so no throughput is recorded", (b, ms) => {
      expect(computeThroughputBps(b, ms)).toBeUndefined();
    });
});

describe("RF-OS-05/06 [RECOMMENDED_ACTIONS] item layout", () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "rec-os-"));
    resetLiveLocaleForTests();
    setLiveLocaleForTests("en-us");
  });
  afterEach(() => { resetLiveLocaleForTests(); fs.rmSync(root, { recursive: true, force: true }); });

  const lines = [
    { rank: 1, score: 8, similarity: 0.5474, throughput: 59 * 1024, text: "alpha body" },
    { rank: 2, score: -7, similarity: 0.506, throughput: 101.3 * 1024, text: "beta body" },
    { rank: 3, score: 10, similarity: 0.4711, throughput: 90, text: "gamma body" },
  ];

  it("RF-OS-05: item = `<l>) Score: S | Throughput: T | Similarity: Si | Overall Score: OS -> narrative`", () => {
    write(root, REC, { active: true, lines });
    const got = items(buildRecommendedActionsBody(root)!);
    const os1 = (8 * (Math.log(59 * 1024 + 1) + 1) * 0.5474 ** 2).toFixed(4);
    expect(got[0]).toBe(`a) Score: 8.0 | Throughput: 59 KB/s | Similarity: 0.5474 | Overall Score: ${os1} -> alpha body`);
    const os3 = (10 * (Math.log(91) + 1) * 0.4711 ** 2).toFixed(4);
    expect(got[2]).toBe(`c) Score: 10.0 | Throughput: 90 B/s | Similarity: 0.4711 | Overall Score: ${os3} -> gamma body`);
    expect(got[1]).toMatch(/^b\) Score: -7\.0 \| Throughput: 101\.3 KB\/s \| Similarity: 0\.5060 \| Overall Score: -\d+\.\d{4} -> beta body$/);
  });

  it("RF-OS-05: the similarity is no longer a trailing suffix", () => {
    write(root, REC, { active: true, lines });
    for (const l of items(buildRecommendedActionsBody(root)!)) expect(l).not.toMatch(/-- Similarity/);
  });

  it("RF-OS-06: pt-br keeps the English labels Score / Throughput / Similarity / Overall Score", () => {
    setLiveLocaleForTests("pt-br");
    write(root, REC, { active: true, lines });
    expect(items(buildRecommendedActionsBody(root)!)[0])
      .toMatch(/^a\) Score: 8\.0 \| Throughput: 59 KB\/s \| Similarity: 0\.5474 \| Overall Score: \d+\.\d{4} -> alpha body$/);
  });

  it("RF-OS-13: legacy item without throughput counts as T = 0 (shown, OS = Sc * Si^2)", () => {
    write(root, REC, { active: true, lines: [{ rank: 1, score: 9, similarity: 0.9, text: "legacy" }] });
    expect(items(buildRecommendedActionsBody(root)!)[0])
      .toBe("a) Score: 9.0 | Throughput: 0 B/s | Similarity: 0.9000 | Overall Score: 7.2900 -> legacy");
  });

  it("RNF-OS-01: item without similarity omits Similarity and Overall Score (Throughput stays)", () => {
    write(root, REC, { active: true, lines: [{ rank: 1, score: 9, throughput: 2048, text: "nosim" }] });
    expect(items(buildRecommendedActionsBody(root)!)[0]).toBe("a) Score: 9.0 | Throughput: 2 KB/s -> nosim");
  });

  it.each([[0], [-3], ["x"], [null]])("RF-OS-13: invalid throughput %s is treated as T = 0", (t) => {
    write(root, REC, { active: true, lines: [{ rank: 1, score: 9, similarity: 0.9, throughput: t, text: "bad" }] });
    const l = items(buildRecommendedActionsBody(root)!)[0]!;
    expect(l).toBe("a) Score: 9.0 | Throughput: 0 B/s | Similarity: 0.9000 | Overall Score: 7.2900 -> bad");
    expect(l).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("RNF-OS-03: every item survives the body cap with its metrics intact", () => {
    const big = Array.from({ length: 7 }, (_, i) => ({
      rank: i + 1, score: 5, similarity: 0.5, throughput: 1000, text: "x".repeat(5000),
    }));
    write(root, REC, { active: true, lines: big });
    const got = items(buildRecommendedActionsBody(root)!);
    expect(got).toHaveLength(7);
    for (const l of got) expect(l).toMatch(/^[a-g]\) Score: 5\.0 \| Throughput: 1000 B\/s \| Similarity: 0\.5000 \| Overall Score: 9\.8859 -> /);
  });
});

describe("RF-OS-07 shown regardless of strict-follow; notice prioritises Overall Score", () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "rec-os-sf-"));
    resetLiveLocaleForTests();
    setLiveLocaleForTests("en-us");
    write(root, REC, { active: true, lines: [{ rank: 1, score: 8, similarity: 0.5, throughput: 4096, text: "alpha" }] });
  });
  afterEach(() => { resetLiveLocaleForTests(); fs.rmSync(root, { recursive: true, force: true }); });

  it.each([[true], [false]])("RF-OS-07: strict-follow recommended_actions=%s still renders the four metrics", (on) => {
    write(root, STATE, { __polyrepl_strict_follow__: { recommended_actions: on }, __polyrepl_learning_active__: true });
    const body = buildRecommendedActionsBody(root)!;
    expect(items(body)[0]).toMatch(/Score: 8\.0 \| Throughput: 4 KB\/s \| Similarity: 0\.5000 \| Overall Score: \d+\.\d{4} -> alpha/);
  });

  it.each([["en", enUs], ["pt", ptBr]] as const)("RF-OS-08: the strict-follow notice (%s) ranks by Overall Score", (_l, cat) => {
    const n = cat["strict_follow.recommended_actions.notice"] as string;
    expect(n).toMatch(/Overall Score/);
    expect(n).not.toMatch(/higher similarity and higher score|maior similaridade e maior pontuação/);
  });
});

describe("RF-OS-04 record-turn forwards the turn throughput to the learner", () => {
  it("RF-OS-04: --throughput reaches the CLI argv", () => {
    const argvs: string[][] = [];
    const execute: LearnerExecute = (_c, argv) => { argvs.push(argv); return '{"ok":true}\n'; };
    runRecordTurnCli("/tmp/x", "env", "action", 5, undefined, { execute, env: {}, throughput: 2048 });
    expect(argvs[0]![argvs[0]!.indexOf("--throughput") + 1]).toBe("2048");
  });
  it("RNF-OS-02: no throughput option -> no flag", () => {
    const argvs: string[][] = [];
    const execute: LearnerExecute = (_c, argv) => { argvs.push(argv); return '{"ok":true}\n'; };
    runRecordTurnCli("/tmp/x", "env", "action", 5, undefined, { execute, env: {} });
    expect(argvs[0]).not.toContain("--throughput");
  });
});
