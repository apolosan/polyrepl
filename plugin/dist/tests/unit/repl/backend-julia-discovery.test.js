// tests/unit/repl/backend-julia-discovery.test.ts
// RF-JR-01..02 / RNF-JR-01: Julia REPL discovery + preamble fragment.
// Plan reference: docs/JULIAREPL_DEVELOPMENT_PLAN.html (Marco 1).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
describe("Julia backend discovery (RF-JR-01..02)", () => {
    let tmpDir;
    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-julia-"));
    });
    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });
    it("RF-JR-01: discoverJulia returns null when no julia binary is in PATH", async () => {
        const { discoverJulia } = await import("../../../src/repl/backend-julia-discovery.js");
        const result = await discoverJulia({
            paths: ["/nonexistent/julia"],
            probeTimeoutMs: 1000,
        });
        expect(result).toBeNull();
    });
    it("RF-JR-02: discoverJulia returns version + path when julia is present", async () => {
        const { discoverJulia } = await import("../../../src/repl/backend-julia-discovery.js");
        const fake = path.join(tmpDir, "julia");
        fs.writeFileSync(fake, "#!/bin/sh\necho 'julia version 1.10.0'\nexit 0\n");
        fs.chmodSync(fake, 0o755);
        const result = await discoverJulia({ paths: [fake], probeTimeoutMs: 1000 });
        expect(result).not.toBeNull();
        expect(result?.version).toBe("1.10.0");
        expect(result?.path).toBe(fake);
    });
    it("RNF-JR-01: juliaInitPreamble seeds AGENT_STATE and prints julia version", async () => {
        const { juliaInitPreamble } = await import("../../../src/repl/backend-julia-discovery.js");
        const preamble = juliaInitPreamble("1.10.0");
        expect(preamble).toContain("AGENT_STATE");
        expect(preamble).toContain("1.10.0");
        expect(preamble).toMatch(/^#=julia=/); // sentinel prefix
    });
});
