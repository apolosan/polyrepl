/**
 * tests/unit/subtasks-removal.test.ts
 *
 * RF-RM-SUB-01..12 — removal battery for the `[SUBTASKS]` / `[SUBTAREFAS]` feature.
 *
 * This battery is the RED gate for docs/REMOVAL_SUBTASKS.md: every assertion names the
 * contract the removal must satisfy. It is deliberately tolerant of the pre-removal tree
 * (it never imports a module that is about to disappear at top level), so it FAILS by
 * assertion — not by collection error — while the feature still exists.
 *
 * Source of the requirement: explicit in-turn user instruction, 2026-10-20
 * ("remova a funcionalidade [SUBTAREFAS]/[SUBTASKS]"). Restriction 15 exception (d).
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it, expect } from "vitest";
import { ENVELOPE_CANONICAL_LABELS, buildCollapsedPreview, buildEnvelope, } from "../../src/repl/envelope.js";
const ROOT = path.resolve(".");
const SRC = path.join(ROOT, "src");
const DIST = path.join(ROOT, "dist");
/** Every .ts file under a directory (recursive, deterministic order). */
function walk(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory())
            walk(full, out);
        else if (entry.isFile() && entry.name.endsWith(".ts"))
            out.push(full);
    }
    return out;
}
/** Minimal, dependency-free envelope fixture (canonical 6-section shape). */
function fixture(extra = {}) {
    return buildEnvelope({
        env: { lang: "lua", node: "?", rep: "lua -i", polyrepl: "test" },
        stateKeys: ["a", "b"],
        agentVersion: 7,
        input: "print(1)",
        output: "1",
        ...extra,
    });
}
// ---------------------------------------------------------------------------
describe("RF-RM-SUB-01 — no source file mentions the removed feature", () => {
    it("src/**/*.ts contains no 'subtask'/'subagent' token (case-insensitive)", () => {
        const offenders = [];
        for (const file of walk(SRC)) {
            const rel = path.relative(ROOT, file);
            const text = fs.readFileSync(file, "utf8");
            if (/subtask|subagent/i.test(text))
                offenders.push(rel);
        }
        expect(offenders).toEqual([]);
    });
});
// ---------------------------------------------------------------------------
describe("RF-RM-SUB-02 — the feature modules no longer exist", () => {
    const gone = [
        "src/repl/subtasks.ts",
        "src/rlm/orchestrator.ts",
        "src/rlm/jev_pre_router.ts",
        "src/rlm/jev_rerank.ts",
        "src/repl/jev_runtime_hooks.ts",
        "src/python/helpers/jev_ranker.py",
    ];
    for (const rel of gone) {
        it(`${rel} is absent from disk`, () => {
            expect(fs.existsSync(path.join(ROOT, rel))).toBe(false);
        });
    }
    // Dynamic import must reject: proves nothing else re-exports the surface.
    const modules = [
        "../../src/repl/subtasks.ts",
        "../../src/rlm/orchestrator.ts",
        "../../src/rlm/jev_pre_router.ts",
        "../../src/rlm/jev_rerank.ts",
        "../../src/repl/jev_runtime_hooks.ts",
    ];
    for (const spec of modules) {
        it(`import(${spec}) rejects`, async () => {
            await expect(import(/* @vite-ignore */ spec)).rejects.toBeTruthy();
        });
    }
});
// ---------------------------------------------------------------------------
describe("RF-RM-SUB-03 — buildEnvelope cannot emit the section", () => {
    it("a legacy payload carrying `subtasks` produces no [SUBTASKS] section", () => {
        const legacy = {
            tasks: [{ title: "t", kind: "trunk", mode: "sequential" }],
            contextAnchored: true,
            summaries: ["did a thing"],
            queued: [],
            notice: "(degraded)",
        };
        const env = fixture({ subtasks: legacy });
        expect(env).not.toContain("[SUBTASKS]");
        expect(env).not.toContain("plan (1 task");
        expect(env).not.toContain("subagent dispatch");
    });
    it("the canonical envelope order is ENV -> MCP|HELPERS -> STATE -> INPUT -> OUTPUT", () => {
        const env = fixture();
        const pos = (marker) => env.indexOf(`## [${marker}]`);
        expect(pos("ENV")).toBeGreaterThanOrEqual(0);
        expect(pos("STATE")).toBeGreaterThan(pos("ENV"));
        expect(pos("INPUT")).toBeGreaterThan(pos("STATE"));
        expect(pos("OUTPUT")).toBeGreaterThan(pos("INPUT"));
    });
});
// ---------------------------------------------------------------------------
describe("RF-RM-SUB-04 — collapsed preview carries no SUBTASKS chip", () => {
    it("summary line is the fixed 4-line contract without a subtask count", () => {
        const preview = buildCollapsedPreview(fixture(), "python");
        const lines = preview.split("\n");
        expect(lines).toHaveLength(4);
        expect(preview).not.toMatch(/SUBTASK/i);
        expect(lines[2]).toContain("REFLECTION:");
        expect(lines[2]).toContain("CONTEXT:");
    });
    it("a legacy envelope still yields the same 4-line summary (parser tolerance)", () => {
        const legacy = fixture().replace("## [STATE]", "## [SUBTASKS]\nplan (2 tasks):\n  - t  [trunk/sequential]\n\n## [STATE]");
        const preview = buildCollapsedPreview(legacy, "python");
        const lines = preview.split("\n");
        expect(lines).toHaveLength(4);
        expect(lines[2]).toContain("STATE:");
        // INPUT/OUTPUT counts must still be derived from the surviving sections.
        expect(lines[2]).toContain("INPUT: 1 ln");
        expect(lines[2]).toContain("OUTPUT: 1 ln");
    });
});
// ---------------------------------------------------------------------------
describe("RF-RM-SUB-05 — canonical label registry", () => {
    it("ENVELOPE_CANONICAL_LABELS is exactly the 12 surviving labels, in order", () => {
        // RF-CONF-06 (2026-10-21): the list carries every RENDERED section, so the
        // localized reverse-map resolves them. RF-UX-NODUMP (2026-10-25): DUMP left
        // the list with its section — a legacy `## [DUMP]` header still resolves at
        // parse time via parseEnvelopeSections' `?? bareLabel` fallback.
        expect([...ENVELOPE_CANONICAL_LABELS]).toEqual([
            "ENV", "MCP", "HELPERS", "SITUATION", "LEARNING", "STATE", "INPUT",
            "RECOMMENDED_ACTIONS", "OUTPUT", "REFLECTION", "CONTEXT", "END",
        ]);
    });
    it("no surviving label is a subtask alias", () => {
        expect(ENVELOPE_CANONICAL_LABELS.some((l) => /subtask/i.test(l))).toBe(false);
    });
});
// ---------------------------------------------------------------------------
describe("RF-RM-SUB-07 — no backend wires the pipeline", () => {
    const tools = [
        "src/tools/luarepl.ts",
        "src/tools/pyrepl.ts",
        "src/tools/jsrepl.ts",
        "src/tools/juliaRepl.ts",
        "src/tools/sbclRepl.ts",
        "src/tools/shellrepl.ts",
        "src/repl/learner-pipeline.ts",
    ];
    for (const rel of tools) {
        it(`${rel} has no decomposition/dispatch wiring`, () => {
            const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
            expect(text).not.toMatch(/subtask/i);
            expect(text).not.toContain("dispatchSubtasks");
            expect(text).not.toContain("createSyntheticSubagentRunner");
            expect(text).not.toContain("applyJevDispatchOptions");
        });
    }
    it("no src file emits a subtasks journal event", () => {
        const offenders = [];
        for (const file of walk(SRC)) {
            const text = fs.readFileSync(file, "utf8");
            if (/event:\s*["']subtasks(_failed)?["']/.test(text))
                offenders.push(path.relative(ROOT, file));
        }
        expect(offenders).toEqual([]);
    });
});
// ---------------------------------------------------------------------------
describe("RF-RM-SUB-09 — i18n catalogs", () => {
    const read = (locale) => fs.readFileSync(path.join(SRC, "i18n", "catalogs", `${locale}.ts`), "utf8");
    const keysOf = (src) => src.split("\n")
        .map((line) => line.match(/^\s*"([A-Za-z0-9_.]+)"\s*:/))
        .filter((m) => m !== null)
        .map((m) => m[1]);
    for (const locale of ["en-us", "pt-br"]) {
        it(`${locale} has no subtask key`, () => {
            expect(keysOf(read(locale)).filter((k) => /subtask/i.test(k))).toEqual([]);
            expect(read(locale)).not.toMatch(/subtask/i);
        });
    }
    it("both catalogs keep key parity after the removal", () => {
        const en = new Set(keysOf(read("en-us")));
        const pt = new Set(keysOf(read("pt-br")));
        expect([...en].filter((k) => !pt.has(k))).toEqual([]);
        expect([...pt].filter((k) => !en.has(k))).toEqual([]);
    });
    it("the section label and plan header keys are gone (not renamed)", () => {
        for (const locale of ["en-us", "pt-br"]) {
            const keys = keysOf(read(locale));
            expect(keys).not.toContain("env.section.SUBTASKS");
            expect(keys).not.toContain("subtasks.plan.header");
            expect(keys).not.toContain("notice.noLlm.subtasks");
            expect(keys).not.toContain("notice.subtasks.unavailable");
        }
    });
});
// ---------------------------------------------------------------------------
describe("RF-RM-SUB-11 — no stale compiled artifact", () => {
    const stale = [
        "repl/subtasks.js",
        "repl/subtasks.d.ts",
        "rlm/orchestrator.js",
        "rlm/jev_pre_router.js",
        "rlm/jev_rerank.js",
        "repl/jev_runtime_hooks.js",
    ];
    for (const rel of stale) {
        it(`dist/${rel} is absent`, () => {
            expect(fs.existsSync(path.join(DIST, rel))).toBe(false);
        });
    }
});
// ---------------------------------------------------------------------------
describe("RF-RM-SUB-12 — requirements matrix records the removal", () => {
    it("every RF-160..RF-167 and RNF-26..RNF-28 row is marked REMOVED", () => {
        const text = fs.readFileSync(path.join(ROOT, "tests", "REQUIREMENTS.md"), "utf8");
        const ids = [
            ...Array.from({ length: 8 }, (_, i) => `RF-16${i}`),
            "RNF-26", "RNF-27", "RNF-28",
        ];
        const missing = ids.filter((id) => {
            const row = text.split("\n").find((l) => l.includes(`**${id}**`));
            return row === undefined || !/REMOVED/.test(row);
        });
        expect(missing).toEqual([]);
    });
});
