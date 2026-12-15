// RF-CLMP-01..15: the CLM provider resolution (pure decision function).
//
// RED-first (AGENTS.md Restriction 2): `src/clm/provider.ts` did not exist.
//
// The CLM domain has a single owner per session: polyrepl's own CLM, or the
// external `pi-clm` extension. When pi-clm is ACTIVE, polyrepl yields the whole
// subsystem — registering its `live_context*` tools would make the pi loader
// report a fatal conflict and the CLI would exit 1.
//
// Golden rule: owner === 'pi-clm' ⇒ polyreplClmActive === false, whatever the
// persisted `/polyrepl clm` flag says.
import { describe, expect, it } from "vitest";
import { resolveClmProvider } from "../../../src/clm/provider.js";
const PI_CLM = "npm:@lolipopshock/pi-clm";
describe("RF-CLMP-01: static detection of an active pi-clm", () => {
    it("RF-CLMP-01.1: a string package spec resolving to pi-clm yields the domain", () => {
        const r = resolveClmProvider({ packages: [PI_CLM] });
        expect(r.owner).toBe("pi-clm");
        expect(r.piClmActive).toBe(true);
        expect(r.source).toBe("detected-pi-clm");
    });
    it("RF-CLMP-01.2: an object-form package entry still means pi-clm is INSTALLED", () => {
        // RF-CLMP-D2: the decision keys on installation, not on "currently loaded".
        const r = resolveClmProvider({ packages: [{ source: PI_CLM }] });
        expect(r.owner).toBe("pi-clm");
        expect(r.polyreplClmActive).toBe(false);
    });
    it("RF-CLMP-01.3: an empty package list keeps polyrepl as the owner", () => {
        expect(resolveClmProvider({ packages: [] }).owner).toBe("polyrepl");
    });
    it("RF-CLMP-01.4: a force-excluded pi-clm is still INSTALLED — polyrepl's CLM stays off", () => {
        const r = resolveClmProvider({ packages: [PI_CLM], extensions: [`-${PI_CLM}`] });
        expect(r.owner).toBe("pi-clm");
        expect(r.polyreplClmActive).toBe(false);
    });
    it("RF-CLMP-01.5: a git spec resolving to pi-clm is active", () => {
        expect(resolveClmProvider({ packages: ["git:github.com/lolipopshock/pi-clm"] }).owner).toBe("pi-clm");
    });
    it("RF-CLMP-01.6: a local path resolving to pi-clm is active", () => {
        expect(resolveClmProvider({ packages: ["/opt/local/pi-clm"] }).owner).toBe("pi-clm");
    });
    it("RF-CLMP-01.7: a polyrepl path is NEVER matched as pi-clm", () => {
        const r = resolveClmProvider({ packages: ["../../../home/einar/Documentos/polyrepl"] });
        expect(r.owner).toBe("polyrepl");
    });
    it("RF-CLMP-01.8: a pi-clm path in argv (CLI extension) is active", () => {
        expect(resolveClmProvider({ argv: ["-e", "/opt/pi-clm"] }).owner).toBe("pi-clm");
    });
    it("RF-CLMP-01.9: an installed package named pi-clm is active", () => {
        expect(resolveClmProvider({ installedPackageNames: ["@lolipopshock/pi-clm"] }).owner).toBe("pi-clm");
    });
});
describe("RF-CLMP-02: the explicit escape hatch wins over detection", () => {
    it("RF-CLMP-02.1: POLYREPL_CLM_PROVIDER=polyrepl CANNOT re-enable polyrepl's CLM while pi-clm is installed", () => {
        const r = resolveClmProvider({
            env: { POLYREPL_CLM_PROVIDER: "polyrepl" },
            packages: [PI_CLM],
        });
        expect(r.owner).toBe("pi-clm");
        expect(r.polyreplClmActive).toBe(false);
        expect(r.reason).toMatch(/installed/);
    });
    it("RF-CLMP-02.3: with pi-clm absent the override keeps polyrepl as the owner", () => {
        const r = resolveClmProvider({ env: { POLYREPL_CLM_PROVIDER: "polyrepl" } });
        expect(r.owner).toBe("polyrepl");
        expect(r.polyreplClmActive).toBe(true);
    });
    it("RF-CLMP-02.2: POLYREPL_CLM_PROVIDER=pi-clm delegates even with no pi-clm present", () => {
        const r = resolveClmProvider({ env: { POLYREPL_CLM_PROVIDER: "pi-clm" } });
        expect(r.owner).toBe("pi-clm");
        expect(r.source).toBe("env-override");
    });
});
describe("RF-CLMP-03: the persisted flag and the golden rule", () => {
    it("RF-CLMP-03.1: the persisted 'off' flag disables polyrepl's CLM", () => {
        const r = resolveClmProvider({ persistedFlag: "off" });
        expect(r.owner).toBe("polyrepl");
        expect(r.polyreplClmActive).toBe(false);
    });
    it("RF-CLMP-03.2: pi-clm ownership wins over a persisted 'on' flag (golden rule)", () => {
        const r = resolveClmProvider({ persistedFlag: "on", packages: [PI_CLM] });
        expect(r.owner).toBe("pi-clm");
        expect(r.polyreplClmActive).toBe(false);
    });
    it("RF-CLMP-03.3: a malformed settings payload fails CLOSED to pi-clm", () => {
        const r = resolveClmProvider({ settingsMalformed: true });
        expect(r.owner).toBe("pi-clm");
        expect(r.polyreplClmActive).toBe(false);
    });
    it("RF-CLMP-03.4: an absent settings payload keeps polyrepl as the owner", () => {
        const r = resolveClmProvider({});
        expect(r.owner).toBe("polyrepl");
        expect(r.polyreplClmActive).toBe(true);
    });
});
describe("RF-CLMP-04: the resolution is self-describing", () => {
    it("RF-CLMP-04.1: every resolution carries a human-readable reason and the persisted flag", () => {
        const r = resolveClmProvider({ persistedFlag: "debug", packages: [PI_CLM] });
        expect(r.reason.length).toBeGreaterThan(10);
        expect(r.persistedFlag).toBe("debug");
    });
});
describe("RF-CLMP-05: the dynamic, capability-based signal (live registry)", () => {
    it("RF-CLMP-05.1: a CLM tool already registered by another extension yields the domain", () => {
        const r = resolveClmProvider({ registeredToolNames: ["read", "live_context_annotate"] });
        expect(r.owner).toBe("pi-clm");
        expect(r.source).toBe("detected-tool-registration");
        expect(r.polyreplClmActive).toBe(false);
    });
    it("RF-CLMP-05.2: any of the three CLM capability names is enough — the owner may be a fork", () => {
        for (const name of ["live_context", "live_context_annotate", "live_context_recall"]) {
            expect(resolveClmProvider({ registeredToolNames: [name] }).owner).toBe("pi-clm");
        }
    });
    it("RF-CLMP-05.3: an unrelated registry keeps polyrepl as the owner", () => {
        const r = resolveClmProvider({ registeredToolNames: ["read", "bash", "my_live_context_tool"] });
        expect(r.owner).toBe("polyrepl");
    });
    it("RF-CLMP-05.4: the env override cannot re-enable polyrepl's CLM over a registry claim", () => {
        const r = resolveClmProvider({
            env: { POLYREPL_CLM_PROVIDER: "polyrepl" },
            registeredToolNames: ["live_context_annotate"],
        });
        expect(r.owner).toBe("pi-clm");
        expect(r.polyreplClmActive).toBe(false);
    });
    it("RF-CLMP-05.5: an installed package name alone disables polyrepl's CLM", () => {
        const r = resolveClmProvider({ installedPackageNames: ["@lolipopshock/pi-clm"] });
        expect(r.owner).toBe("pi-clm");
        expect(r.polyreplClmActive).toBe(false);
        expect(r.reason).toMatch(/installed/);
    });
});
