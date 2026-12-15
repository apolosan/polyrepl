// RF-OC-CLM-OWN-01..02: pi-clm is a pi extension and cannot load inside the OpenCode server,
// so under the OpenCode host polyrepl's own CLM owns the domain (same rule as Claude Code).
import { describe, expect, it } from "vitest";
import { resolveClmProvider } from "../../../src/clm/provider.js";
const OC = { POLYREPL_HOST: "opencode" };
describe("RF-OC-CLM-OWN: CLM ownership under the OpenCode host", () => {
    it.each([
        ["nothing detected", {}],
        ["pi-clm installed for pi", { packages: ["npm:@lolipopshock/pi-clm@1.2.3"] }],
        ["own CLM tools already registered", { registeredToolNames: ["polyrepl", "live_context", "live_context_annotate"] }],
        ["explicit pi-clm override (meaningless in OpenCode)", { env: { ...OC, POLYREPL_CLM_PROVIDER: "pi-clm" } }],
    ])("RF-OC-CLM-OWN-01: polyrepl owns and runs CLM — %s", (_l, extra) => {
        const r = resolveClmProvider({ env: OC, ...extra });
        expect(r.owner).toBe("polyrepl");
        expect(r.polyreplClmActive).toBe(true);
        expect(r.piClmActive).toBe(false);
    });
    it("RF-OC-CLM-OWN-02: the persisted `/polyrepl clm off` is honoured under OpenCode", () => {
        const r = resolveClmProvider({ env: OC, persistedFlag: "off", packages: ["npm:@lolipopshock/pi-clm@1.2.3"] });
        expect(r.owner).toBe("polyrepl");
        expect(r.polyreplClmActive).toBe(false);
    });
});
