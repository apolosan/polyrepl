// tests/unit/repl/backend-sbcl-discovery.test.ts
// RF-LP-01..02 / RNF-LP-01: SBCL (Common Lisp) backend — discovery + preamble.
// Plan reference: docs/LISPREPL_DEVELOPMENT_PLAN.html (Marco 1).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
describe("SBCL backend discovery (RF-LP-01..02)", () => {
    let tmpDir;
    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-sbcl-"));
    });
    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });
    it("RF-LP-01: discoverSbcl returns null when sbcl is absent", async () => {
        const { discoverSbcl } = await import("../../../src/repl/backend-sbcl-discovery.js");
        const result = await discoverSbcl({
            paths: ["/nonexistent/sbcl"],
            probeTimeoutMs: 1000,
        });
        expect(result).toBeNull();
    });
    it("RF-LP-02: discoverSbcl returns version + path when sbcl is present", async () => {
        const { discoverSbcl } = await import("../../../src/repl/backend-sbcl-discovery.js");
        const fake = path.join(tmpDir, "sbcl");
        fs.writeFileSync(fake, "#!/bin/sh\necho 'SBCL 2.4.1'\nexit 0\n");
        fs.chmodSync(fake, 0o755);
        const result = await discoverSbcl({ paths: [fake], probeTimeoutMs: 1000 });
        expect(result).not.toBeNull();
        expect(result?.version).toBe("2.4.1");
        expect(result?.path).toBe(fake);
    });
    it("RNF-LP-01: sbclInitPreamble seeds AGENT_STATE hash table and exports dump", async () => {
        const { sbclInitPreamble } = await import("../../../src/repl/backend-sbcl-discovery.js");
        const preamble = sbclInitPreamble("2.4.1");
        expect(preamble).toContain("*agent-state*");
        expect(preamble).toContain("polyrepl-dump");
        expect(preamble).toContain("2.4.1");
        expect(preamble).toMatch(/^#\?=sbcl=/); // sentinel prefix
    });
});
