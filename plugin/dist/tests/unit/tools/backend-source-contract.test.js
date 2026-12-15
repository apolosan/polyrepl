// tests/unit/tools/backend-source-contract.test.ts
//
// RF-SEAM-08 (BLOCKER regression, 2026-11-20): the backend tool FILES are part of
// the immutable contract. Six existing suites read them as TEXT and assert
// properties that a pure "thin adapter" rewrite silently dropped:
//
//   tests/unit/repl-conformance.test.ts        13-section success envelope,
//                                              signal.aborted, session_error journal,
//                                              conformance.js + backendGuidelines
//   tests/unit/turn-timeout-uniform.test.ts    clampTurnTimeoutMs( + "default 120000"
//   tests/unit/model-text-cap.test.ts          ./model-text-cap.js, capped infra text,
//                                              "error: payload.tool.isError ? "" : undefined"
//   tests/unit/mcp-channel-wiring.test.ts      ../mcp/broker-spawn.js + guard-broker order
//   tests/unit/mcp-narrative-tools.test.ts     runLearnerPipeline(
//   tests/integration/narrative-conformance    runLearnerPipeline(
//
// Restriction 15 forbids editing those tests, so the ADAPTER files must carry the
// real call sites again — injected into the pipeline as per-language hooks rather
// than inlined as a duplicated turn body. This battery pins every one of those
// assertions in a single place, so the next refactor fails HERE first.
//
// It also records the source-scan inventory for the still-pending migration of
// luarepl/pyrepl/jsrepl/shellrepl (RF-SEAM-07): grepping tests/ for
// readFileSync(... "src/tools/<x>.ts") before touching those files is mandatory.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
const ROOT = join(process.cwd());
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const BACKENDS = [
    { lang: "julia", file: "src/tools/juliaRepl.ts", label: "julia" },
    { lang: "lisp", file: "src/tools/sbclRepl.ts", label: "sbcl" },
];
/** The 13 inputs every success envelope must pass (repl-conformance RF-CONF-01). */
const SECTION_INPUTS = [
    "mcp", "env", "stateKeys", "agentVersion", "input", "output", "helpers",
    "learning", "situation", "recommendedActions", "context", "reflection", "dump",
];
describe.each(BACKENDS)("RF-SEAM-08: $file keeps its scanned source contract", ({ lang, file, label }) => {
    const text = read(file);
    it("RF-CONF-01: the last buildEnvelope block feeds all 13 sections", () => {
        const blocks = text.split("buildEnvelope({").slice(1);
        expect(blocks.length, "at least one buildEnvelope call").toBeGreaterThan(0);
        const last = blocks[blocks.length - 1];
        const missing = SECTION_INPUTS.filter((key) => !new RegExp(`(?:^|[\\s{,])${key}\\s*[:,]`).test(last));
        expect(missing).toEqual([]);
    });
    it("RF-CONF-04: the pre-abort guard is textual and carries the per-language label", () => {
        expect(text).toMatch(/signal\??\.aborted/);
        expect(text).toContain(`[CANCELLED] ${label} turn aborted before start`);
    });
    it("RF-CONF-07: the session_error journal names the backend", () => {
        expect(text).toContain('event: "session_error"');
        expect(text).toContain(`backend: "${lang}"`);
    });
    it("RF-CONF-05: the shared guideline builder is consumed", () => {
        expect(text).toContain('from "./conformance.js"');
        expect(text).toContain("backendGuidelines(");
    });
    it("RF-TIMEOUT: the timeout clamps through the shared helper with the documented default", () => {
        expect(text).toContain("clampTurnTimeoutMs(");
        expect(text).toMatch(/default\s+120000/);
    });
    it("RF-REPLCORE-06: the infrastructure-failure envelope is capped before it is returned", () => {
        expect(text).toContain('from "./model-text-cap.js"');
        expect(text).toContain("const capped = capModelText(envelope, projectRoot)");
        expect(text).toContain("text: capped.text");
        // F-REPLCORE-07: a raw e.message interpolation is the regression.
        expect(text).not.toMatch(/session error: \$\{e instanceof Error/);
    });
    it("RF-CONF-08c: the broker starts AFTER the builtin guard", () => {
        expect(text).toContain('from "../mcp/broker-spawn.js"');
        expect(text).toContain("ensureMcpBroker(projectRoot)");
        const guard = text.indexOf("runBuiltinGuard(projectRoot)");
        const broker = text.indexOf("ensureMcpBroker(projectRoot)");
        expect(guard).toBeGreaterThan(-1);
        expect(broker).toBeGreaterThan(guard);
    });
    it("RF-CONF-13: the narrative phase is delegated to runLearnerPipeline(", () => {
        expect(text).toContain("runLearnerPipeline(");
    });
    it("RF-ANY-18b: the failed tool turn keeps the error channel empty", () => {
        expect(text).toContain('error: payload.tool.isError ? "" : undefined');
    });
    it("RF-CONF-02 / RF-CONF-03: no literal agentVersion and no '?' host runtime", () => {
        expect(text).not.toMatch(/agentVersion:\s*[01]\s*[,}]/);
        expect(text).not.toMatch(/node:\s*"\?"/);
    });
});
describe("RF-SEAM-07: the pending four-backend migration must respect the same scan", () => {
    // Inventory, not an assertion of absence: these suites read the four files as
    // text, so a rewrite of luarepl/pyrepl/jsrepl/shellrepl must satisfy them too.
    const SCANNED = [
        "tests/unit/repl-conformance.test.ts",
        "tests/unit/turn-timeout-uniform.test.ts",
        "tests/unit/model-text-cap.test.ts",
        "tests/unit/mcp-channel-wiring.test.ts",
        "tests/unit/mcp-narrative-tools.test.ts",
        "tests/integration/narrative-conformance.test.ts",
    ];
    it("RF-SEAM-07: every scanning suite names the four pending backends", () => {
        const joined = SCANNED.map(read).join("\n");
        for (const backend of ["luarepl", "pyrepl", "jsrepl", "shellrepl"]) {
            expect(joined, `${backend} must appear in the scan inventory`).toContain(backend);
        }
    });
});
