// RF-CC-CLM-OWN-01..03: under the Claude Code host pi-clm cannot load (it is a pi
// extension), so polyrepl's own CLM must own the domain — even when pi-clm is installed
// on disk for pi, and even when polyrepl's own CLM tools are already in the registry.
// Under pi, the existing single-owner rules stay byte-identical.
import { describe, expect, it } from "vitest";
import { resolveClmProvider } from "../../../src/clm/provider.js";
const CC = { POLYREPL_HOST: "claude-code" };
const piClmInstalled = { packages: ["npm:@lolipopshock/pi-clm@1.2.3"] };
const ownToolsRegistered = { registeredToolNames: ["polyrepl", "live_context", "live_context_annotate", "live_context_recall"] };
describe("RF-CC-CLM-OWN: CLM ownership under the Claude Code host", () => {
    it.each([
        ["nothing detected", {}],
        ["pi-clm installed for pi", piClmInstalled],
        ["own CLM tools already registered (re-run of session_start)", ownToolsRegistered],
        ["explicit pi-clm override (meaningless in Claude Code)", { env: { ...CC, POLYREPL_CLM_PROVIDER: "pi-clm" } }],
    ])("RF-CC-CLM-OWN-01: polyrepl owns and runs CLM — %s", (_l, extra) => {
        const r = resolveClmProvider({ env: CC, ...extra });
        expect(r.owner).toBe("polyrepl");
        expect(r.polyreplClmActive).toBe(true);
        expect(r.piClmActive).toBe(false);
    });
    it("RF-CC-CLM-OWN-02: the user's persisted `/polyrepl clm off` is still honoured", () => {
        const r = resolveClmProvider({ env: CC, persistedFlag: "off", ...piClmInstalled });
        expect(r.owner).toBe("polyrepl");
        expect(r.polyreplClmActive).toBe(false);
    });
    it("RF-CC-CLM-OWN-03: under pi (no host marker) an installed pi-clm still takes the domain", () => {
        const r = resolveClmProvider({ env: {}, ...piClmInstalled });
        expect(r.owner).toBe("pi-clm");
        expect(r.polyreplClmActive).toBe(false);
    });
});
