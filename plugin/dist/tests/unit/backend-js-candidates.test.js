// RF-764: Node discovery — POLYREPL_NODE override, PATH probe >=18, abort with candidates.
import { describe, expect, it, vi } from "vitest";
import { discoverJsInterpreter } from "../../src/repl/backend-js.js";
describe("backend-js candidates (RF-764)", () => {
    it("RF-764: honors POLYREPL_NODE override and returns its version", async () => {
        // Inject a probe that fakes a successful version read.
        const fakeProbe = vi.fn(async () => ({ ok: true, version: "20.0.0" }));
        const d = await discoverJsInterpreter({
            overrideBin: "/custom/bin/node",
            probe: fakeProbe,
        });
        expect(d.bin).toBe("/custom/bin/node");
        expect(d.version).toBe("20.0.0");
        expect(fakeProbe).toHaveBeenCalled();
    });
    it("RF-764: rejects Node versions < 18 with actionable error", async () => {
        const fakeProbe = vi.fn(async () => ({ ok: true, version: "16.20.0" }));
        await expect(discoverJsInterpreter({ overrideBin: "/old/node", probe: fakeProbe })).rejects.toThrow(/< 18/);
    });
    it("RF-764: abort lists candidate paths (POLYREPL_NODE hint, system paths)", async () => {
        const failingProbe = vi.fn(async () => ({ ok: false, version: "" }));
        await expect(discoverJsInterpreter({ overrideBin: "/missing/node", probe: failingProbe })).rejects.toThrow(/POLYREPL_NODE/);
    });
    it("RF-764: probe failure is reported in the error message (no silent fallback)", async () => {
        const failingProbe = vi.fn(async () => ({ ok: false, version: "" }));
        try {
            await discoverJsInterpreter({ overrideBin: "/x/node", probe: failingProbe });
            throw new Error("expected throw");
        }
        catch (e) {
            expect(e.message).toMatch(/no Node|probe failed/i);
        }
    });
});
