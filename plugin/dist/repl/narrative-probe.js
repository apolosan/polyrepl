// src/repl/narrative-probe.ts
//
// RF-NARR-PROBE-01: MEASURE THE PROVIDER, not the schedule.
//
// The 2026-11-10 incident (.agent/events.log) proved the narrative cannot fit
// its window because the provider IGNORES the token and thinking budgets we
// send: 1709 estimated tokens came back under a 1024-token ceiling, and the
// first answer was usually reasoning-only (content:null plus the deliberation).
// Picking the lever — option A (reasoning off on the wire), option G (a
// cheaper model) or a re-derived ceiling (K) — needs MEASUREMENT, and the
// measurement must run through the production path: a shell probe cannot reach
// the provider, it lives behind the host model registry.
//
// Two rules make the probe trustworthy:
//
//   1. The matrix (P1..P8) and the decision rule are fixed BEFORE the run
//      (docs/TIMEOUT_PLAN.md §6). A probe that could be re-tuned to fit its
//      own result would measure nothing.
//   2. The report is written OUTSIDE the learning lane (.agent/probe/), so a
//      probe never pollutes the (environment, action, score) pair index.
//
// The module is PURE except for the report writer: the matrix, the runner and
// the decision rule take their dependencies as arguments, so the whole
// contract is testable without a provider, a network or a clock.
import * as fs from "node:fs";
import * as path from "node:path";
import { buildProviderOptions, extractAssistantText, providerCallMeta, THINKING_ONLY_MARKER, } from "../rlm/backend.js";
/** The probe writes here — NEVER under .agent/learning (the pair index). */
export const NARRATIVE_PROBE_DIR = ".agent/probe";
/** The provider ceiling every cell asks for (pi-ai's MIN_ANSWER_TOKENS floor). */
const NARRATIVE_PROBE_MAX_TOKENS = 1024;
/** The thinking budget today's request sends. */
const NARRATIVE_PROBE_THINKING_TOKENS = 256;
/** The reasoning effort today's request sends. */
const NARRATIVE_PROBE_REASONING_EFFORT = "minimal";
/** How many consecutive runs the p95 cells (P7, P8) perform. */
const NARRATIVE_PROBE_REPEATS = 20;
/** How many DISTINCT prompts the p95 cells rotate over. */
const NARRATIVE_PROBE_PROMPTS = 5;
/**
 * The matrix, fixed before the run (docs/TIMEOUT_PLAN.md §6).
 *
 *   P1  today's request (bounded thinking)      — is the ceiling honoured?
 *   P2  reasoning disabled                      — latency and prose without reasoning
 *   P3  legacy shape (no thinking keys)         — the control baseline
 *   P4  2-token prompt, P2 shape                — the provider floor (warm vs cold)
 *   P5  768-token prompt, P2 shape              — the effective prose rate
 *   P6  P5 against the cheapest registered model — does a cheaper model exist?
 *   P7  today's request, rotated prompts x N    — the per-phase p95 (rung 1 evidence)
 *   P8  the rung-2 shape, rotated prompts x N   — what rung 2 buys and costs
 */
export function buildNarrativeProbeMatrix(opts) {
    const repeat = opts?.repeat ?? NARRATIVE_PROBE_REPEATS;
    const todayShape = {
        maxTokens: NARRATIVE_PROBE_MAX_TOKENS,
        thinkingBudgetTokens: NARRATIVE_PROBE_THINKING_TOKENS,
        reasoningEffort: NARRATIVE_PROBE_REASONING_EFFORT,
    };
    const rung2Shape = {
        maxTokens: NARRATIVE_PROBE_MAX_TOKENS,
        noThinking: true,
    };
    const legacyShape = { maxTokens: NARRATIVE_PROBE_MAX_TOKENS };
    return [
        { id: "P1", label: "today's request (bounded thinking)", request: todayShape, repeat: 1, promptMode: "narrative" },
        { id: "P2", label: "reasoning disabled", request: rung2Shape, repeat: 1, promptMode: "narrative" },
        { id: "P3", label: "legacy shape (no thinking keys)", request: legacyShape, repeat: 1, promptMode: "narrative" },
        { id: "P4", label: "provider floor (2-token prompt)", request: rung2Shape, repeat: 1, promptMode: "short" },
        { id: "P5", label: "effective prose rate (768-token prompt)", request: rung2Shape, repeat: 1, promptMode: "narrative" },
        { id: "P6", label: "cheapest registered model", request: rung2Shape, repeat: 1, promptMode: "narrative", useCheapestModel: true },
        { id: "P7", label: "per-phase p95 (rotated prompts)", request: todayShape, repeat, promptMode: "narrative" },
        { id: "P8", label: "rung-2 shape (rotated prompts)", request: rung2Shape, repeat, promptMode: "narrative" },
    ];
}
/** Nearest-rank percentile — no interpolation, so the value is a real sample. */
function percentile(samples, q) {
    if (samples.length === 0)
        return 0;
    const sorted = [...samples].sort((a, b) => a - b);
    const rank = Math.ceil(q * sorted.length);
    return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
}
/**
 * Run the matrix once. A failing cell is RECORDED and the matrix CONTINUES:
 * a probe that dies on the first provider hiccup measures nothing.
 */
export async function runNarrativeProbe(opts) {
    const matrix = opts.matrix ?? buildNarrativeProbeMatrix();
    const now = opts.now ?? Date.now;
    const cells = [];
    for (const cell of matrix) {
        const latenciesMs = [];
        const stopReasons = [];
        const errors = [];
        let usage;
        let reasoningOnlyCount = 0;
        let proseCount = 0;
        const promptCount = Math.max(1, opts.prompts.narrative.length);
        const model = cell.useCheapestModel
            ? (opts.models?.cheapest ?? opts.models?.active)
            : opts.models?.active;
        for (let run = 0; run < cell.repeat; run += 1) {
            const prompt = cell.promptMode === "short"
                ? opts.prompts.short
                : (opts.prompts.narrative[run % promptCount] ?? "");
            try {
                const outcome = await opts.call(cell, prompt, run, model);
                latenciesMs.push(outcome.latencyMs);
                if (outcome.stopReason !== undefined)
                    stopReasons.push(outcome.stopReason);
                if (outcome.usage !== undefined)
                    usage = outcome.usage;
                if (outcome.reasoningOnly === true)
                    reasoningOnlyCount += 1;
                else
                    proseCount += 1;
            }
            catch (err) {
                errors.push(err instanceof Error ? err.message : String(err));
            }
        }
        cells.push({
            id: cell.id,
            label: cell.label,
            repeat: cell.repeat,
            promptMode: cell.promptMode,
            latenciesMs,
            p50Ms: percentile(latenciesMs, 0.5),
            p95Ms: percentile(latenciesMs, 0.95),
            stopReasons,
            usage,
            reasoningOnlyCount,
            proseCount,
            errors,
            useCheapestModel: cell.useCheapestModel === true,
        });
    }
    const report = {
        ts: new Date(now()).toISOString(),
        activeModel: opts.activeModel,
        cheapestModel: opts.cheapestModel,
        promptSource: opts.promptSource,
        cells,
        decision: { optionA: "inconclusive", optionG: false, rationale: "not measured" },
    };
    report.decision = decideNarrativeProbe(report);
    return report;
}
/**
 * The decision rule, fixed BEFORE the run (docs/TIMEOUT_PLAN.md §6):
 *
 *   P2 much faster than P1 AND P2 returns prose  => option A justified;
 *   P1 and P2 equally slow                         => option A dropped (pivot);
 *   a cheaper model exists                         => option G preferred.
 *
 * "Much faster" is pinned here as a 2x ratio on the p50 — a threshold that
 * cannot be re-tuned after seeing the numbers.
 */
export function decideNarrativeProbe(report) {
    const optionG = report.cheapestModel !== undefined && report.cheapestModel !== report.activeModel;
    const p1 = report.cells.find((c) => c.id === "P1");
    const p2 = report.cells.find((c) => c.id === "P2");
    if (!p1 || !p2 || p1.latenciesMs.length === 0 || p2.latenciesMs.length === 0) {
        return {
            optionA: "inconclusive",
            optionG,
            rationale: "P1/P2 produced no measurement — option A stays undecided",
        };
    }
    const muchFaster = p2.p50Ms > 0 && p2.p50Ms <= p1.p50Ms / 2;
    if (muchFaster && p2.proseCount > 0) {
        return {
            optionA: "justified",
            optionG,
            rationale: `P2 p50 ${p2.p50Ms}ms is at most half of P1 p50 ${p1.p50Ms}ms and P2 returned prose — ` +
                "option A (reasoning off on the wire) is justified",
        };
    }
    const equallySlow = p1.p50Ms > 0 && Math.abs(p1.p50Ms - p2.p50Ms) <= p1.p50Ms * 0.25;
    if (equallySlow) {
        return {
            optionA: "dropped",
            optionG,
            rationale: `P1 p50 ${p1.p50Ms}ms and P2 p50 ${p2.p50Ms}ms are equally slow — the cost is not the ` +
                "reasoning, option A is dropped",
        };
    }
    return {
        optionA: "inconclusive",
        optionG,
        rationale: `P1 p50 ${p1.p50Ms}ms vs P2 p50 ${p2.p50Ms}ms — inconclusive`,
    };
}
function modelKey(model) {
    return model.provider ? `${model.provider}/${model.id}` : model.id;
}
/** The registry key of a model object ({ id, provider }). */
export function modelKeyOf(model) {
    if (!model || typeof model.id !== "string" || model.id.length === 0)
        return undefined;
    return model.provider ? `${model.provider}/${model.id}` : model.id;
}
function blendedPrice(model) {
    const input = typeof model.price?.input === "number" ? model.price.input : Number.POSITIVE_INFINITY;
    const output = typeof model.price?.output === "number" ? model.price.output : Number.POSITIVE_INFINITY;
    return input + output;
}
/**
 * The cheapest model that is CHEAPER THAN THE ACTIVE ONE.
 * An unpriced catalogue yields no ranking: without a price there is no
 * "cheapest", and guessing would make the decision rule meaningless.
 */
export function cheapestModelId(models, activeModelId) {
    const priced = models.filter((m) => typeof m.price?.input === "number" || typeof m.price?.output === "number");
    if (priced.length === 0)
        return undefined;
    const active = priced.find((m) => modelKey(m) === activeModelId);
    let cheapest = priced[0];
    for (const model of priced) {
        if (blendedPrice(model) < blendedPrice(cheapest))
            cheapest = model;
    }
    if (active !== undefined && blendedPrice(cheapest) >= blendedPrice(active))
        return undefined;
    return modelKey(cheapest);
}
/**
 * Write the report OUTSIDE the learning lane. Returns the absolute path.
 * The filename is the ISO timestamp, so consecutive probes never collide.
 */
export function writeNarrativeProbeReport(projectRoot, report, now) {
    const dir = path.join(projectRoot, NARRATIVE_PROBE_DIR);
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date((now ?? Date.now)()).toISOString().replace(/[:.]/g, "-");
    const file = path.join(dir, `${stamp}.json`);
    fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    return file;
}
const PROBE_SOURCE_EXTENSIONS = [".ts", ".js", ".mjs"];
/** Bounded scan of the project's own sources — the prompts are real content. */
function collectSourceFiles(projectRoot, count) {
    const roots = [path.join(projectRoot, "src"), projectRoot];
    const found = [];
    const walk = (dir, depth) => {
        if (found.length >= count || depth > 3)
            return;
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            if (found.length >= count)
                return;
            if (entry.name === "node_modules" || entry.name.startsWith("."))
                continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full, depth + 1);
                continue;
            }
            if (PROBE_SOURCE_EXTENSIONS.includes(path.extname(entry.name)))
                found.push(full);
        }
    };
    for (const root of roots) {
        walk(root, 0);
        if (found.length >= count)
            break;
    }
    return found;
}
function sliceFile(file, chars) {
    try {
        return fs.readFileSync(file, "utf8").slice(0, chars);
    }
    catch {
        return "";
    }
}
/**
 * The narrative prompt set: real project sources at the measured narrative
 * size (~768 tokens), one per distinct file. A project with no readable
 * sources falls back to a deterministic filler of the SAME size, and the
 * report says which one it used — a probe must never pretend its prompt was
 * realistic when it was not.
 */
export function buildProbePrompts(projectRoot, opts) {
    const count = Math.max(1, opts?.count ?? NARRATIVE_PROBE_PROMPTS);
    const chars = Math.max(64, (opts?.tokens ?? 768) * 4);
    const files = collectSourceFiles(projectRoot, count);
    const narrative = [];
    for (let index = 0; index < count; index += 1) {
        const file = files[index];
        const body = file
            ? sliceFile(file, chars)
            : `// synthetic probe filler ${index}\n${"const filler = 1;\n".repeat(Math.ceil(chars / 18))}`;
        narrative.push([
            "You are the narrative engine of an agent REPL session.",
            "Describe the turn below in plain prose, at most 1500 characters.",
            "",
            "--- script ---",
            body,
            "",
            "--- previous context ---",
            "The previous turn described the environment and the action taken.",
        ].join("\n"));
    }
    return {
        short: "ok",
        narrative,
        source: files.length > 0 ? "source-files" : "synthetic",
    };
}
function probeTextOf(message) {
    try {
        return extractAssistantText(message);
    }
    catch {
        return "";
    }
}
/**
 * Run the matrix against the HOST registry — the production provider path.
 * The active model answers every cell but P6, which asks the cheapest
 * registered model.
 */
export async function runHostNarrativeProbe(opts) {
    const call = async (cell, prompt, _run, model) => {
        const options = buildProviderOptions(undefined, undefined, undefined, undefined, cell.request.maxTokens, cell.request.thinkingBudgetTokens, cell.request.noThinking, 
        // RF-NARR-REASON-01: the model gates its own reasoning options.
        model);
        const startedAt = Date.now();
        const message = await opts.registry.complete(model, { messages: [{ role: "user", content: prompt, timestamp: startedAt }] }, options);
        const meta = providerCallMeta(message, options);
        const text = probeTextOf(message);
        return {
            ok: true,
            latencyMs: Date.now() - startedAt,
            stopReason: meta.stopReason,
            usage: meta.usage,
            reasoningOnly: text.startsWith(THINKING_ONLY_MARKER),
            textChars: text.length,
        };
    };
    return runNarrativeProbe({
        call,
        matrix: opts.matrix,
        prompts: { short: opts.prompts.short, narrative: opts.prompts.narrative },
        activeModel: opts.activeModelId,
        cheapestModel: opts.cheapestModelId,
        promptSource: opts.prompts.source,
        models: { active: opts.model, cheapest: opts.cheapestModel },
        now: opts.now,
    });
}
