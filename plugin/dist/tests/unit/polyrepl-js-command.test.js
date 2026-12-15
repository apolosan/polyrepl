// RF-772: /polyrepl js on|off|activate|deactivate recognized; 3-way mutual exclusion.
import { describe, expect, it } from "vitest";
import { handleReplSubcommand } from "../../src/tools/repl-toggle.js";
function fakeApi(active) {
    const captured = {};
    return {
        getActiveTools: () => active,
        setActiveTools: (next) => {
            captured.last = next;
        },
        captured,
    };
}
describe("/polyrepl js command (RF-772)", () => {
    it("RF-772: 'js on' is recognized (does not return null)", () => {
        const api = fakeApi([]);
        const r = handleReplSubcommand(["js", "on"], api);
        expect(r).not.toBeNull();
        expect(r?.activeRepl).toBe("js");
    });
    it("RF-772: 'js activate' is an alias for 'js on'", () => {
        const api = fakeApi([]);
        const r = handleReplSubcommand(["js", "activate"], api);
        expect(r?.activeRepl).toBe("js");
    });
    it("RF-772: 'js off' returns the complement of js (lua+python, by 3-way exclusion)", () => {
        const api = fakeApi(["polyrepl"]);
        const r = handleReplSubcommand(["js", "off"], api);
        expect(r).not.toBeNull();
        // Off cycles to ONE of the complements (3-way semantics)
        expect(["lua", "python"]).toContain(r?.activeRepl);
    });
    it("RF-772: unknown subcommand throws (falls through to usage)", () => {
        const api = fakeApi([]);
        expect(() => handleReplSubcommand(["js", "nope"], api)).toThrow();
    });
    it("RF-772: 'rust on' returns null (unknown language falls through)", () => {
        const api = fakeApi([]);
        const r = handleReplSubcommand(["rust", "on"], api);
        expect(r).toBeNull();
    });
});
