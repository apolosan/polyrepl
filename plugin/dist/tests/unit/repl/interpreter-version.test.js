// RF-ENV-LABEL — the interpreter version shown in [ENV] comes from the interpreter itself
// (`julia --version`, `sbcl --version`), probed once, never throwing, "?" when unknown.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { interpreterVersion, parseInterpreterVersion, resetInterpreterVersionCacheForTests } from "../../../src/repl/interpreter-version.js";
beforeEach(() => resetInterpreterVersionCacheForTests());
describe("RF-ENV-LABEL: parseInterpreterVersion", () => {
    it.each([
        ["julia", "julia version 1.11.2\n", "1.11.2"],
        ["julia", "julia version 1.10.0-rc1", "1.10.0-rc1"],
        ["sbcl", "SBCL 2.4.1\n", "2.4.1"],
        ["sbcl", "SBCL 2.2.6.debian", "2.2.6.debian"],
    ])("RF-ENV-LABEL: %s %j -> %s", (kind, out, expected) => {
        expect(parseInterpreterVersion(kind, out)).toBe(expected);
    });
    it.each([["julia", ""], ["julia", "garbage"], ["sbcl", "command not found"], ["sbcl", "SBCL"]])("RF-ENV-LABEL: %s with unparseable output %j is unknown, not a guess", (kind, out) => expect(parseInterpreterVersion(kind, out)).toBe("?"));
});
describe("RF-ENV-LABEL: interpreterVersion", () => {
    it("RF-ENV-LABEL: probes once per interpreter and caches the answer", () => {
        const run = vi.fn(() => "julia version 1.11.2");
        expect(interpreterVersion("julia", "julia", run)).toBe("1.11.2");
        expect(interpreterVersion("julia", "julia", run)).toBe("1.11.2");
        expect(run).toHaveBeenCalledTimes(1);
    });
    it("RF-ENV-LABEL: caches per binary, so two different julia installs are not confused", () => {
        const run = vi.fn((bin) => (bin === "a" ? "julia version 1.9.0" : "julia version 1.11.0"));
        expect(interpreterVersion("julia", "a", run)).toBe("1.9.0");
        expect(interpreterVersion("julia", "b", run)).toBe("1.11.0");
    });
    it("RF-ENV-LABEL: a missing interpreter (the probe throws) yields ? and never throws", () => {
        const run = () => { throw new Error("ENOENT"); };
        expect(interpreterVersion("sbcl", "sbcl", run)).toBe("?");
    });
    it("RF-ENV-LABEL: an unknown answer is not cached forever — a later install is picked up", () => {
        let installed = false;
        const run = () => { if (!installed)
            throw new Error("ENOENT"); return "SBCL 2.4.1"; };
        expect(interpreterVersion("sbcl", "sbcl", run)).toBe("?");
        installed = true;
        expect(interpreterVersion("sbcl", "sbcl", run)).toBe("2.4.1");
    });
});
