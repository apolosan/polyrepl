/**
 * RF-510 (R2 of the v2 plan): `/polyrepl caps` and `/polyrepl learn …` must parse safely and
 * never side-effect on unknown input. Pure parser — the command wiring consumes it.
 */
import { describe, expect, it } from "vitest";
import { parseCapabilitySubcommand } from "../../src/repl/capabilities.js";
describe("parseCapabilitySubcommand (RF-510)", () => {
    it("RF-510: recognizes the caps subcommand and its flags", () => {
        expect(parseCapabilitySubcommand("caps")).toEqual({ kind: "caps", json: false });
        expect(parseCapabilitySubcommand("caps --json")).toEqual({ kind: "caps", json: true });
    });
    it("RF-510: recognizes every learn action and rejects unknown ones without side effects", () => {
        for (const sub of ["status", "scan", "skills", "config", "purge"]) {
            expect(parseCapabilitySubcommand(`learn ${sub}`)).toEqual({ kind: "learn", sub });
        }
        expect(parseCapabilitySubcommand("learn promote x")).toEqual({ kind: "learn", sub: "promote", arg: "x" });
        expect(parseCapabilitySubcommand("learn explode")).toEqual({ kind: "unknown" });
        expect(parseCapabilitySubcommand("")).toEqual({ kind: "unknown" });
        expect(parseCapabilitySubcommand("   ")).toEqual({ kind: "unknown" });
    });
    it("RF-510: is total and whitespace-tolerant (no throw on adversarial input)", () => {
        for (const raw of ["  CAPS ", "\tlearn   status\t", "caps --json --wat", "\u0000"]) {
            expect(() => parseCapabilitySubcommand(raw)).not.toThrow();
        }
        expect(parseCapabilitySubcommand("  CAPS ")).toEqual({ kind: "caps", json: false });
        expect(parseCapabilitySubcommand("\tlearn   status\t")).toEqual({ kind: "learn", sub: "status" });
    });
});
