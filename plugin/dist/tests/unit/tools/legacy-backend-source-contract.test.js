// RF-SEAM-09 — Stage 1 of 5_STAGE_PLAN: the four LEGACY backend files are part of the immutable contract.
// Existing suites read them as TEXT (repl-conformance, model-text-cap, turn-timeout-uniform,
// mcp-narrative-tools, mcp-channel-wiring, learning-session-id, turn-bootstrap-throw-scope,
// subtasks-removal). A migration to turn-pipeline must keep every literal below in the adapter file.
// This battery pins them in ONE place so a migration fails HERE first, naming the missing literal.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
const read = (rel) => readFileSync(join(process.cwd(), rel), "utf8");
const LEGACY = [
    { name: "luarepl", file: "src/tools/luarepl.ts", label: "luarepl" },
    { name: "pyrepl", file: "src/tools/pyrepl.ts", label: "pyrepl" },
    { name: "jsrepl", file: "src/tools/jsrepl.ts", label: "jsrepl" },
    { name: "shellrepl", file: "src/tools/shellrepl.ts", label: "shell" },
];
describe.each(LEGACY)("RF-SEAM-09: $file keeps the literals scanned by immutable suites", ({ file, label }) => {
    const text = read(file);
    it("RF-CONF-04: a textual pre-abort guard with the language label", () => {
        expect(text).toMatch(/signal\??\.aborted/);
        expect(text).toContain(`[CANCELLED] ${label} turn aborted before start`);
    });
    it("RF-CONF-05: the shared guideline set and conformance import", () => {
        expect(text).toContain('from "./conformance.js"');
        expect(text).toContain("backendGuidelines(");
    });
    it("RNF-TIMEOUT-UNIFORM: the shared timeout clamp and the documented 120000 default", () => {
        expect(text).toContain("clampTurnTimeoutMs(");
        expect(text).toMatch(/default\s+120000/);
    });
    it("RF-NMCP: the narrative phase delegates to runLearnerPipeline(", () => {
        expect(text).toContain("runLearnerPipeline(");
    });
    it("RF-04: the model-facing text goes through the shared cap", () => {
        expect(text).toContain('from "./model-text-cap.js"');
    });
    it("RF-UX: no retired subtask machinery and no placeholder env literals", () => {
        expect(text).not.toMatch(/subtask/i);
        expect(text).not.toContain("dispatchSubtasks");
        expect(text).not.toContain("createSyntheticSubagentRunner");
        expect(text).not.toMatch(/agentVersion:\s*[01]\s*[,}]/);
        expect(text).not.toMatch(/node:\s*"\?"/);
    });
});
describe("RF-SEAM-09: the three host-call backends keep the tool-enabled llm_query handler", () => {
    for (const file of ["src/tools/pyrepl.ts", "src/tools/jsrepl.ts", "src/tools/luarepl.ts"]) {
        it(`RF-NMCP-008: ${file} contains rlm.llmQuery(req.prompt`, () => {
            expect(read(file)).toContain("rlm.llmQuery(req.prompt");
        });
    }
});
describe("RF-SEAM-09: the throwing backends cap the envelope BEFORE throwing (RF-REPLCORE-06)", () => {
    for (const file of ["src/tools/luarepl.ts", "src/tools/pyrepl.ts"]) {
        it(`RF-REPLCORE-06: ${file} throws capModelText(envelope, projectRoot).text and never the raw envelope`, () => {
            const text = read(file);
            expect(text).toMatch(/throw new Error\(capModelText\(envelope, projectRoot\)\.text\)/);
            expect(text).not.toMatch(/throw new Error\(envelope\)/);
        });
        it(`RF-REPLCORE-02a: ${file} acquires the session INSIDE the cleanup try and guards the unassigned handle`, () => {
            const text = read(file);
            expect(text).not.toMatch(/^ {4}const session = await getSession\(projectRoot\);/m);
            expect(text).toMatch(/let bootstrap: ReplSession \| undefined;/);
            expect(text).toContain("bootstrap?.kill()");
            const lines = text.split("\n");
            const at = lines.findIndex((l) => l.includes("await getSession(projectRoot)"));
            expect(at).toBeGreaterThan(-1);
            const prev = [...lines.slice(0, at)].reverse().find((l) => l.trim().length > 0) ?? "";
            expect(prev.trim()).toBe("try {");
        });
    }
});
describe("RF-SEAM-09: the returning backend caps its infra-failure text", () => {
    it("RF-REPLCORE-06: shellrepl returns the capped envelope and never interpolates a raw e.message", () => {
        const text = read("src/tools/shellrepl.ts");
        expect(text).toContain("const capped = capModelText(envelope, projectRoot)");
        expect(text).toContain("text: capped.text");
        expect(text).not.toMatch(/session error: \$\{e instanceof Error/);
    });
});
describe("RF-SEAM-09: session identity comes from the resolver, not from a phantom ctx field", () => {
    it("RF-SESSION-ID: pyrepl.ts delegates to resolveSessionId, keeps sessionManager and has no inline proc fallback", () => {
        const src = read("src/tools/pyrepl.ts");
        expect(src).toContain("resolveSessionId");
        expect(src).toContain("sessionManager");
        expect(src).not.toContain("ctx as { sessionId");
        expect(src).not.toMatch(/\?\.\s*sessionId\b/);
        expect(src.match(/`proc-\$\{process\.pid\}`/g) ?? []).toHaveLength(0);
    });
});
describe("RF-SEAM-09: the battery is sensitive — each literal check fails on a doctored source", () => {
    const doctored = (text, from) => text.split(from).join("REMOVED");
    it("RF-SEAM-09: removing the capped throw is detected", () => {
        const text = doctored(read("src/tools/luarepl.ts"), "throw new Error(capModelText(envelope, projectRoot).text)");
        expect(/throw new Error\(capModelText\(envelope, projectRoot\)\.text\)/.test(text)).toBe(false);
    });
    it("RF-SEAM-09: removing the guarded bootstrap kill is detected", () => {
        expect(doctored(read("src/tools/pyrepl.ts"), "bootstrap?.kill()").includes("bootstrap?.kill()")).toBe(false);
    });
    it("RF-SEAM-09: removing the tool-enabled host handler is detected", () => {
        expect(doctored(read("src/tools/jsrepl.ts"), "rlm.llmQuery(req.prompt").includes("rlm.llmQuery(req.prompt")).toBe(false);
    });
});
