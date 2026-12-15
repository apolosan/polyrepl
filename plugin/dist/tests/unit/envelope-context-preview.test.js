import { describe, expect, it } from "vitest";
import { buildEnvelope, buildCollapsedPreview } from "../../src/repl/envelope.js";
import { rememberLocale, resetLiveLocaleForTests } from "../../src/i18n/index.js";
const NARRATIVE = [
    "O agente ajustou dois arquivos de teste para verificar mensagens completas",
    'como "LUAREPL selected" e "PYREPL selected", em vez de procurarmos',
    "apenas os identificadores entre colchetes.",
].join("\n");
function envelopeWithContext(context = NARRATIVE) {
    return buildEnvelope({
        env: { lang: "python", py: "3.12.0", ipykernel: "7.3.0", jc: "8.9.1", zmq: "27.2.0", rep: "uv", polyrepl: "0.24.0" },
        stateKeys: ["a", "b"],
        agentVersion: 2,
        input: "print('hi')",
        output: "hi",
        context,
    });
}
describe("RF-UX-CTX: the collapsed preview carries the [CONTEXT] narrative", () => {
    it("RF-UX-CTX-01: the collapsed frame shows the [CONTEXT] body verbatim", () => {
        const out = buildCollapsedPreview(envelopeWithContext(), "python");
        expect(out).toContain("O agente ajustou dois arquivos de teste");
        expect(out).toContain("apenas os identificadores entre colchetes.");
    });
    it("RF-UX-CTX-02: the narrative is the FIRST thing in the frame", () => {
        const out = buildCollapsedPreview(envelopeWithContext(), "python");
        const lines = out.split("\n").filter((l) => l.trim().length > 0);
        const narrativeAt = lines.findIndex((l) => l.includes("O agente ajustou"));
        expect(narrativeAt, "the narrative must be present").toBeGreaterThanOrEqual(0);
        // Nothing but the frame header may precede it.
        expect(narrativeAt).toBeLessThanOrEqual(1);
    });
    it("RF-UX-CTX-03: metadata counts do NOT crowd out the narrative", () => {
        const out = buildCollapsedPreview(envelopeWithContext(), "python");
        // The old frame was a metadata summary; the narrative replaces it.
        expect(out).not.toMatch(/INPUT:\s*\d+\s*ln/);
        expect(out).not.toMatch(/REFLECTION:\s*\d+\s*ln/);
    });
    it("RF-UX-CTX-04: a localized envelope ([CONTEXTO]) is recognized", () => {
        // The pt-br catalog renders the section as `## [CONTEXTO]`.
        const ptbr = [
            "## [AMBIENTE]", "\x60\x60\x60text", "lang=python", "\x60\x60\x60", "",
            "## [CONTEXTO]", "\x60\x60\x60text", NARRATIVE, "\x60\x60\x60", "",
            "## [FIM]",
        ].join("\n");
        const out = buildCollapsedPreview(ptbr, "python");
        expect(out).toContain("O agente ajustou dois arquivos de teste");
    });
    it("RF-UX-CTX-04b: the frame header uses the LOCALIZED context label", () => {
        rememberLocale("pt-br");
        try {
            const out = buildCollapsedPreview(envelopeWithContext(), "python");
            expect(out.split("\n")[0]).toBe("## [CONTEXTO]");
        }
        finally {
            resetLiveLocaleForTests();
        }
    });
    it("RF-UX-CTX-05: an envelope WITHOUT context still collapses (no crash)", () => {
        const noContext = buildEnvelope({
            env: { lang: "python", py: "3.12.0", ipykernel: "7.3.0", jc: "8.9.1", zmq: "27.2.0", rep: "uv", polyrepl: "0.24.0" },
            stateKeys: ["a"],
            agentVersion: 2,
            input: "print('hi')",
            output: "hi",
        });
        const out = buildCollapsedPreview(noContext, "python");
        expect(out.length).toBeGreaterThan(0);
        // Without a narrative the frame falls back to the metadata summary.
        expect(out).toMatch(/INPUT:/);
    });
    it("RF-UX-CTX-06: a DEGRADATION notice is not promoted to the frame content", () => {
        // When the sub-LLM cannot produce a context (RF-76), the [CONTEXT] section
        // holds a notice, not a narrative. The notice carries no information about
        // the action, so the frame must fall back to the metadata summary.
        const notice = "(context unavailable \u2014 sub-LLM not active this turn)";
        const out = buildCollapsedPreview(envelopeWithContext(notice), "python");
        expect(out).not.toContain("sub-LLM not active");
        expect(out).toMatch(/INPUT:/);
    });
});
