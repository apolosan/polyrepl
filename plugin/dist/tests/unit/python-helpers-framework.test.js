// RF-94: Python helpers framework auto-registration works whether the module
// is imported standalone (sys.path-style) or as part of a package.
// The bridge does `import framework as _framework` after inserting the helpers
// dir into sys.path; framework.py previously used `from . import fs` which only
// works inside a package, so the entire auto-registration would fail. The fix
// uses absolute imports (or a try-absolute-then-relative fallback).
import { spawnSync } from "node:child_process";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
const PYTHON = process.env.PYREPL_PYTHON ?? "python3";
const HELPERS_DIR = path.resolve(process.cwd(), "src/python/helpers");
describe("RF-94: Python helpers framework auto-registers packs on import", () => {
    it("RF-94: framework.catalog() returns at least fs, sh, json, path, time, text, state (no 'unavailable')", () => {
        const script = [
            "import sys",
            `sys.path.insert(0, ${JSON.stringify(HELPERS_DIR)})`,
            "import framework",
            "out = framework.catalog()",
            "print('---CATALOG-BEGIN---')",
            "print(out)",
            "print('---CATALOG-END---')",
        ].join("\n");
        const r = spawnSync(PYTHON, ["-c", script], { encoding: "utf8", timeout: 30_000 });
        expect(r.status).toBe(0);
        const stdout = r.stdout ?? "";
        const m = /---CATALOG-BEGIN---\n([\s\S]*?)\n---CATALOG-END---/.exec(stdout);
        expect(m).not.toBeNull();
        const catalog = m[1];
        // Each registered pack should appear in the catalog under a `## <pack>` heading
        for (const pack of ["fs", "sh", "json", "path", "time", "text", "state"]) {
            expect(catalog).toContain(`\n## ${pack}\n`);
        }
        // And the catalog MUST NOT be the unavailability fallback
        expect(catalog).not.toMatch(/catalog unavailable/i);
    }, 60_000);
});
