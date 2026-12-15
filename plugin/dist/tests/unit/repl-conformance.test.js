/**
 * tests/unit/repl-conformance.test.ts
 *
 * RF-CONF-01..07 — six-backend conformance battery (2026-10-21).
 *
 * The six REPLs must present the SAME envelope sections and run the SAME workflow steps,
 * with only the documented language peculiarities differing (MCP transport, helper naming,
 * cold-start budgets). These assertions encode that contract:
 *
 *   RF-CONF-01  every backend passes all 13 section inputs to buildEnvelope
 *   RF-CONF-02  no backend hardcodes AGENT_VERSION (no `agentVersion: 0|1` literal)
 *   RF-CONF-03  no backend renders `node: "?"` (the host is Node for all six)
 *   RF-CONF-04  every backend checks a pre-aborted signal before touching the session
 *   RF-CONF-05  every backend shares ONE guideline builder (helpers + MCP + state + timeout)
 *   RF-CONF-06  the envelope label sequence is identical for the six ENV shapes
 *   RF-CONF-07  the docs matrix records the legitimate divergences (no silent re-divergence)
 *
 * Source: explicit in-turn user instruction, 2026-10-21 ("TODOS os REPLs DEVEM ... apresentar
 * as mesmas seções e executar os mesmos workflows").
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it, expect } from "vitest";
import { buildEnvelope, buildEnvelopeSections, ENVELOPE_CANONICAL_LABELS } from "../../src/repl/envelope.js";
const ROOT = path.resolve(".");
const TOOLS = {
    lua: "src/tools/luarepl.ts",
    python: "src/tools/pyrepl.ts",
    js: "src/tools/jsrepl.ts",
    shell: "src/tools/shellrepl.ts",
    julia: "src/tools/juliaRepl.ts",
    lisp: "src/tools/sbclRepl.ts",
};
/** Last buildEnvelope({...}) call in the file — the success path (error envelopes come first). */
function successEnvelopeBlock(text) {
    let last = "";
    let pos = 0;
    for (;;) {
        const i = text.indexOf("buildEnvelope({", pos);
        if (i < 0)
            break;
        let depth = 0;
        const start = text.indexOf("{", i);
        let j = start;
        for (; j < text.length; j++) {
            if (text[j] === "{")
                depth += 1;
            else if (text[j] === "}") {
                depth -= 1;
                if (depth === 0)
                    break;
            }
        }
        last = text.slice(i, j + 1);
        pos = j;
    }
    return last;
}
/** Key names; matched as `name:` or the shorthand `name,` inside the call block. */
const SECTION_INPUTS = [
    "mcp", "env", "stateKeys", "agentVersion", "input", "output", "helpers",
    "learning", "situation", "recommendedActions", "context", "reflection", "dump",
];
function hasKey(block, key) {
    return new RegExp("(?:^|[\\s{,])" + key + "\\s*[:,]").test(block) || block.includes(key + ",");
}
describe("RF-CONF-01 — every backend feeds the same 13 sections", () => {
    for (const [lang, rel] of Object.entries(TOOLS)) {
        it(`${lang}: the success envelope passes all section inputs`, () => {
            const block = successEnvelopeBlock(fs.readFileSync(path.join(ROOT, rel), "utf8"));
            expect(block.length, "no buildEnvelope call found").toBeGreaterThan(50);
            const missing = SECTION_INPUTS.filter((k) => !hasKey(block, k));
            expect(missing, `${lang} missing: ${missing.join(", ")}`).toEqual([]);
        });
    }
});
describe("RF-CONF-02 — AGENT_VERSION is live, never a literal", () => {
    for (const [lang, rel] of Object.entries(TOOLS)) {
        it(`${lang}: no hardcoded agentVersion 0/1`, () => {
            const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
            expect(text).not.toMatch(/agentVersion:\s*[01]\s*[,}]/);
        });
    }
});
describe("RF-CONF-03 — the host runtime is reported, not '?'", () => {
    for (const [lang, rel] of Object.entries(TOOLS)) {
        it(`${lang}: env.node is not "?"`, () => {
            const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
            expect(text).not.toMatch(/node:\s*"\?"/);
        });
    }
});
describe("RF-CONF-04 — pre-aborted calls short-circuit in every backend", () => {
    for (const [lang, rel] of Object.entries(TOOLS)) {
        it(`${lang}: checks signal.aborted before starting`, () => {
            const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
            expect(text).toMatch(/signal\??\.aborted/);
        });
    }
});
describe("RF-CONF-05 — one shared guideline builder (helpers + MCP + state + timeout)", () => {
    for (const [lang, rel] of Object.entries(TOOLS)) {
        it(`${lang}: consumes backendGuidelines`, () => {
            const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
            expect(text).toContain('from "./conformance.js"');
            expect(text).toContain("backendGuidelines(");
        });
    }
    it("each language's guideline set names its helpers surface, its MCP form, state and timeout", async () => {
        const mod = await import("../../src/tools/conformance.js");
        const cases = [
            ["lua", "mcp.call("],
            ["python", "mcp.call("],
            ["js", "mcp.call("],
            ["julia", "mcp_call("],
            ["lisp", "mcp-call"],
            ["shell", "mcp_call "],
        ];
        for (const [language, mcpForm] of cases) {
            const lines = mod.backendGuidelines(language).join("\n");
            expect(lines, `${language} helpers`).toContain("helpers.");
            expect(lines, `${language} mcp`).toContain(mcpForm);
            expect(lines, `${language} state`).toContain("AGENT_STATE");
            expect(lines, `${language} timeout`).toContain("timeout_ms");
        }
    });
});
describe("RF-CONF-13 — unsupervised-learning parity (proactive proposal + shared card transform)", () => {
    const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
    const LEARNER_PATHS = [
        "src/repl/learner-pipeline.ts", // shell / Julia / Lisp
        "src/tools/jsrepl.ts",
        "src/tools/luarepl.ts",
        "src/tools/pyrepl.ts",
    ];
    for (const rel of LEARNER_PATHS) {
        if (rel === "src/repl/learner-pipeline.ts") {
            it(`${rel}: takes, marks and journals the proposal`, () => {
                const src = read(rel);
                expect(src).toContain("takeProactiveProposal(");
                expect(src).toContain("triggerSurfaceMark(");
                expect(src).toContain('"proactive_surfaced"');
                expect(src).toContain("withProactiveProposal(");
            });
        }
        else {
            it(`${rel}: delegates the proposal flow to the shared pipeline`, () => {
                expect(read(rel)).toContain("runLearnerPipeline(");
            });
        }
    }
    it("the CLI-delegating backends reach the gate through the shared pipeline", () => {
        for (const rel of ["src/tools/shellrepl.ts", "src/tools/juliaRepl.ts", "src/tools/sbclRepl.ts"]) {
            expect(read(rel)).toContain("runLearnerPipeline");
        }
    });
    it("no backend keeps a private copy of the card transform", () => {
        const offenders = [];
        for (const rel of [...LEARNER_PATHS, "src/repl/learning-proactive.ts"]) {
            const src = read(rel);
            if (rel === "src/repl/learning-proactive.ts")
                continue;
            if (src.includes("effectiveCardForProactive"))
                offenders.push(rel);
        }
        expect(offenders).toEqual([]);
    });
});
describe("RF-CONF-07 — an infrastructure failure is journaled in every backend", () => {
    for (const [lang, rel] of Object.entries(TOOLS)) {
        it(`${lang}: journals session_error`, () => {
            const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
            expect(text).toContain('event: "session_error"');
            expect(text).toMatch(new RegExp(`backend: "${lang}"`));
        });
    }
});
describe("RF-CONF-06 — identical label sequence for the six ENV shapes", () => {
    const envs = [
        ["lua", { lang: "lua", node: "22", rep: "lua5.5 -i", polyrepl: "x" }],
        ["python", { lang: "python", py: "3.14", ipykernel: "7", jc: "8", zmq: "27", rep: "python", polyrepl: "x" }],
        ["js", { lang: "js", node: "22", rep: "node bridge", polyrepl: "x" }],
        ["shell", { lang: "shell", bash: "5.2", node: "22", rep: "bash", polyrepl: "x" }],
        ["julia", { lang: "julia", node: "22", rep: "julia", polyrepl: "x" }],
        ["lisp", { lang: "lisp", node: "22", rep: "sbcl", polyrepl: "x" }],
    ];
    const full = {
        mcp: "- srv (stdio, tools=1)",
        env: envs[0][1],
        stateKeys: ["a"],
        agentVersion: 3,
        input: "x",
        output: "y\n",
        helpers: "helpers.fs.read_file",
        learning: "turns=1",
        situation: "env body",
        recommendedActions: "act",
        context: "ctx",
        reflection: "action: ok\nanalysis:\n[reinforcement] [score:+10]",
        dump: { ok: true, path: "/tmp/state.json", bytes: 10, keyCount: 1 },
    };
    for (const [lang, env] of envs) {
        it(`${lang}: renders the canonical 13 labels in order`, () => {
            const labels = buildEnvelopeSections({ ...full, env }).map((s) => s.label);
            expect(labels).toEqual([...ENVELOPE_CANONICAL_LABELS]);
        });
    }
    it("a JS-shaped payload with dump renders NO [DUMP] (RF-UX-NODUMP)", () => {
        // The [DUMP] section is retired on every backend, JS included — the dump
        // payload is accepted by buildEnvelope but never rendered.
        const env = buildEnvelope({ ...full, env: envs[2][1] });
        expect(env).not.toContain("## [DUMP]");
        expect(env).toContain("## [END]");
    });
});
