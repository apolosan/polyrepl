// tests/unit/clm/steering.test.ts
// RF-CLM-041: complete steering document (loaded into LLM via before_agent_start).
import { describe, expect, it } from "vitest";
import { buildSteeringDocument, validateSteeringDocument, formatSteeringDocument, DEFAULT_SECTIONS, } from "../../../src/clm/steering.js";
describe("steering (RF-CLM-041)", () => {
    it("RF-CLM-041: DEFAULT_SECTIONS includes mission, constraints, workflow, examples", () => {
        const names = DEFAULT_SECTIONS.map((s) => s.name);
        expect(names).toContain("mission");
        expect(names).toContain("constraints");
        expect(names).toContain("workflow");
        expect(names).toContain("examples");
    });
    it("RF-CLM-041: buildSteeringDocument produces a document with all default sections", () => {
        const doc = buildSteeringDocument();
        expect(doc.sections.length).toBe(DEFAULT_SECTIONS.length);
    });
    it("RF-CLM-041: buildSteeringDocument allows custom sections override", () => {
        const custom = [
            { name: "custom-1", content: "First custom section." },
        ];
        const doc = buildSteeringDocument({ sections: custom });
        expect(doc.sections.length).toBe(1);
        expect(doc.sections[0]?.name).toBe("custom-1");
    });
    it("RF-CLM-041: validateSteeringDocument returns ok=true for a well-formed doc", () => {
        const doc = buildSteeringDocument();
        const r = validateSteeringDocument(doc);
        expect(r.ok).toBe(true);
    });
    it("RF-CLM-041: validateSteeringDocument returns ok=false when mission is missing", () => {
        const doc = buildSteeringDocument({ sections: [] });
        const r = validateSteeringDocument(doc);
        expect(r.ok).toBe(false);
        expect(r.reason).toMatch(/mission/i);
    });
    it("RF-CLM-041: validateSteeringDocument returns ok=false for empty content", () => {
        const doc = { version: 1, sections: [{ name: "mission", content: "" }] };
        const r = validateSteeringDocument(doc);
        expect(r.ok).toBe(false);
    });
    it("RF-CLM-041: formatSteeringDocument renders sections as markdown", () => {
        const doc = buildSteeringDocument();
        const md = formatSteeringDocument(doc);
        expect(md).toMatch(/^## /m); // markdown heading
        expect(md).toContain("mission");
    });
    it("RF-CLM-041: buildSteeringDocument rejects section names containing special chars", () => {
        const custom = [{ name: "bad name with spaces", content: "x" }];
        expect(() => buildSteeringDocument({ sections: custom })).toThrow();
    });
});
