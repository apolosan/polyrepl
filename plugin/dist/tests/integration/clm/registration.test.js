// tests/integration/clm/registration.test.ts
// RF-W1: pi.registerTool(liveContextTool) — tool must appear in LLM toolset.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import polyreplExtension from "../../../src/index.js";
import { assumePiClmAbsent, cleanupPiClmAbsent } from "../../helpers/clm-absent.js";
describe("clm/registration (RF-W1)", () => {
    beforeEach(() => assumePiClmAbsent());
    afterEach(() => cleanupPiClmAbsent());
    it("registers live_context tool with pi when CLM is ON (default)", () => {
        const registered = [];
        const pi = {
            registerTool: (t) => registered.push(t.name),
            registerCommand: () => { },
            on: () => { },
            getAllTools: () => registered.map((name) => ({ name })),
        };
        delete process.env.POLYREPL_CLM; // default = ON after user instruction 2026-10
        polyreplExtension(pi);
        expect(registered).toContain("live_context");
    });
    it("does NOT register live_context when POLYREPL_CLM=off (explicit opt-out)", () => {
        const registered = [];
        const pi = {
            registerTool: (t) => registered.push(t.name),
            registerCommand: () => { },
            on: () => { },
        };
        process.env.POLYREPL_CLM = "off";
        try {
            polyreplExtension(pi);
            expect(registered).not.toContain("live_context");
        }
        finally {
            delete process.env.POLYREPL_CLM;
        }
    });
});
