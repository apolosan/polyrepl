// RF-431/432: libhub catalog MUST list every Tier-1 and Tier-2 library
// with the canonical schema {name, tier, pip_name, import_name, pack, helpers}.
// All assertions use JSON serialization. sys.path only adds src/python/ (NOT
// src/python/helpers/) to avoid helpers/json.py shadowing the stdlib json module.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
const ROOT = process.cwd();
function pyImport(src) {
    return spawnSync("python3", ["-c", src], {
        encoding: "utf8",
        timeout: 60_000,
        env: { ...process.env, POLYREPL_TEST_ROOT: "" },
    });
}
const IMPORT_HELPERS = `
import sys, os, json
root = ${JSON.stringify(ROOT)}
sys.path.insert(0, os.path.join(root, "src", "python"))
import libhub
`;
const REQUIRED_KEYS = [
    "name", "tier", "pip_name", "import_name", "pack", "helpers",
];
describe("RF-431: libhub catalog schema is well-formed for every entry", () => {
    it("catalog() returns a list with at least 14 entries (Tier-1 + Tier-2)", () => {
        const r = pyImport(`${IMPORT_HELPERS}
import json
catalog = libhub.catalog()
print("DATA", json.dumps({"n": len(catalog), "tiers": sorted({e["tier"] for e in catalog})}))
`);
        expect(r.status).toBe(0);
        const m = /DATA (\{.*\})/.exec(r.stdout ?? "");
        expect(m).not.toBeNull();
        const data = JSON.parse(m[1]);
        expect(data.n).toBeGreaterThanOrEqual(14);
        expect(data.tiers).toEqual([1, 2]);
    });
    it("every catalog entry has all 6 required keys with correct types", () => {
        const r = pyImport(`${IMPORT_HELPERS}
import json
catalog = libhub.catalog()
errors = []
for e in catalog:
    for k in ${JSON.stringify(REQUIRED_KEYS)}:
        if k not in e:
            errors.append(f"{e.get('name','?')} missing key {k}")
    if not isinstance(e.get("tier"), int) or e["tier"] not in (1, 2):
        errors.append(f"{e.get('name','?')} tier not 1 or 2: got {type(e.get('tier')).__name__}={e.get('tier')}")
    if not isinstance(e.get("helpers"), list) or len(e["helpers"]) == 0:
        errors.append(f"{e.get('name','?')} helpers empty or not a list")
print("ERRORS", json.dumps(errors))
print("NENTRIES", len(catalog))
`);
        expect(r.status).toBe(0);
        const errMatch = /ERRORS (\[[\s\S]*?\])/m.exec(r.stdout ?? "");
        expect(errMatch).not.toBeNull();
        let errors = [];
        try {
            errors = JSON.parse(errMatch[1]);
        }
        catch {
            errors = [errMatch[1]];
        }
        expect(errors, JSON.stringify(errors)).toEqual([]);
    });
    it("catalog contains at least 14 Tier-1 entries (matches Step 1 lock)", () => {
        const r = pyImport(`${IMPORT_HELPERS}
import json
catalog = libhub.catalog()
tier1 = [e for e in catalog if e["tier"] == 1]
print("DATA", json.dumps({"n": len(tier1), "names": sorted([e["name"] for e in tier1])}))
`);
        expect(r.status).toBe(0);
        const m = /DATA (\{.*\})/.exec(r.stdout ?? "");
        expect(m).not.toBeNull();
        const data = JSON.parse(m[1]);
        expect(data.n).toBeGreaterThanOrEqual(14);
    });
});
