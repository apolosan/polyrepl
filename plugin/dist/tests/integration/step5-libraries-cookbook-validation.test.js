// RF-431 + RF-435 (Step 5): docs/LIBRARIES.md cookbook references are VALID.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
const ROOT = process.cwd();
const REQUIREMENTS_TXT = `${ROOT}/src/python/requirements.txt`;
const COOKBOOK = `${ROOT}/docs/LIBRARIES.md`;
describe("RF-431/435: docs/LIBRARIES.md cross-references are valid", () => {
    it("the cookbook file exists, is non-empty, and has the required structure", () => {
        expect(fs.existsSync(COOKBOOK)).toBe(true);
        const text = fs.readFileSync(COOKBOOK, "utf8");
        expect(text.length).toBeGreaterThan(1000);
        expect(text).toMatch(/^# Libraries/m);
        expect(text).toMatch(/## Recipes/);
        expect(text).toMatch(/## Cross-reference/);
        expect(text).toMatch(/## See also/);
    });
    it("every helpers.<pack>.<fn> referenced in cookbook resolves to a real helper function", () => {
        const text = fs.readFileSync(COOKBOOK, "utf8");
        const re = /helpers\.([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)/g;
        const refs = new Set();
        let mm;
        while ((mm = re.exec(text)) !== null) {
            refs.add(`${mm[1]}.${mm[2]}`);
        }
        expect(refs.size, `expected ≥ 10 references, got ${refs.size}`).toBeGreaterThanOrEqual(10);
        const probeLines = ["import sys, json"];
        probeLines.push(`sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python")})`);
        probeLines.push(`sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python/helpers")})`);
        probeLines.push("import framework");
        probeLines.push("import libhub");
        probeLines.push(`refs = ${JSON.stringify(Array.from(refs))}`);
        probeLines.push("results = {}");
        probeLines.push("for r in refs:");
        probeLines.push("    pack, fn = r.split('.')");
        probeLines.push("    if pack == 'libhub':");
        probeLines.push("        results[r] = hasattr(libhub, fn)");
        probeLines.push("    else:");
        probeLines.push("        mod = framework._PACKS.get(pack)");
        probeLines.push("        results[r] = (mod is not None) and hasattr(mod, fn)");
        probeLines.push("print('RESULTS', json.dumps(results))");
        const r = spawnSync("uv", [
            "run", "--no-project", "--python", "3.12",
            "--with-requirements", REQUIREMENTS_TXT,
            "python", "-c", probeLines.join("\n"),
        ], { encoding: "utf8", timeout: 240_000, env: { ...process.env, UV_NO_DOWNLOAD: "0" } });
        expect(r.status).toBe(0);
        const mm2 = /RESULTS (\{.*\})/s.exec(r.stdout ?? "");
        expect(mm2, `stdout: ${r.stdout}`).not.toBeNull();
        const results = JSON.parse(mm2[1]);
        const missing = Object.entries(results).filter(([_, ok]) => !ok).map(([k]) => k);
        expect(missing, `cookbook references not in framework: ${missing.join(", ")}`).toEqual([]);
    });
    it("libhub module exposes the public API used by the cookbook", () => {
        const probeLines = [
            "import sys, json",
            `sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python")})`,
            `sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python/helpers")})`,
            "import libhub",
            "api = ['catalog', 'list_tier', 'status', 'policy', 'ensure']",
            "missing = [n for n in api if not hasattr(libhub, n) or not callable(getattr(libhub, n))]",
            "print('MISSING', json.dumps(missing))",
        ];
        const r = spawnSync("uv", [
            "run", "--no-project", "--python", "3.12",
            "--with-requirements", REQUIREMENTS_TXT,
            "python", "-c", probeLines.join("\n"),
        ], { encoding: "utf8", timeout: 240_000, env: { ...process.env, UV_NO_DOWNLOAD: "0" } });
        expect(r.status).toBe(0);
        const mm3 = /MISSING (\[[^\]]*\])/.exec(r.stdout ?? "");
        expect(mm3).not.toBeNull();
        const missing = JSON.parse(mm3[1]);
        expect(missing, `libhub public API missing: ${missing.join(", ")}`).toEqual([]);
    });
});
