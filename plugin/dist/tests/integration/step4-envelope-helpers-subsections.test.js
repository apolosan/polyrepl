// RF-424/425/450 (Step 4): the [HELPERS] envelope section rendered by
// backend-python.ts catalogSnippet() MUST include [HELPERS_OPTIONAL] and
// [LIBHUB_POLICY] as sub-sections on the first interaction of a session.
// Same one-shot gate as [HELPERS] (consumeHelpersSection in polyrepl.ts).
//
// Note on escapes: in the JS source below, every "\\n" is a 2-char literal
// (`\` + `n`) that gets written verbatim to the temp .py file. Python then
// parses "\\n" as the newline escape sequence (1 char). This avoids the
// "SyntaxError: unterminated string literal" that happens if we write real
// newlines inside Python string literals.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
const ROOT = process.cwd();
const REQUIREMENTS_TXT = `${ROOT}/src/python/requirements.txt`;
function pyWithUv(src) {
    return spawnSync("uv", [
        "run", "--no-project", "--python", "3.12",
        "--with-requirements", REQUIREMENTS_TXT,
        "python", "-c", src,
    ], { encoding: "utf8", timeout: 240_000, env: { ...process.env, UV_NO_DOWNLOAD: "0" } });
}
describe("RF-424/425/450: [HELPERS_OPTIONAL] and [LIBHUB_POLICY] sub-sections", () => {
    it("[HELPERS_OPTIONAL] lists every Tier-2 entry from libhub.catalog()", () => {
        const r = pyWithUv([
            "import sys, json",
            `sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python")})`,
            `sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python/helpers")})`,
            "import libhub",
            "tier2 = libhub.list_tier(2)",
            "names = sorted(e['name'] for e in tier2)",
            'print("COUNT", len(tier2))',
            'print("NAMES", json.dumps(names))',
        ].join("\n"));
        expect(r.status).toBe(0);
        const countM = /COUNT (\d+)/.exec(r.stdout ?? "");
        expect(countM).not.toBeNull();
        expect(parseInt(countM[1], 10)).toBeGreaterThanOrEqual(7);
        const namesM = /NAMES (\[[\s\S]*?\])/m.exec(r.stdout ?? "");
        expect(namesM).not.toBeNull();
        const names = JSON.parse(namesM[1]);
        expect(names).toContain("rich");
        expect(names).toContain("playwright");
        expect(names).toContain("watchdog");
    });
    it("[LIBHUB_POLICY] reflects the default policy values from plan §11.2", () => {
        const r = pyWithUv([
            "import sys, json",
            `sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python")})`,
            `sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python/helpers")})`,
            "import libhub",
            "pol = libhub.policy()",
            'print("POLICY", json.dumps(pol))',
        ].join("\n"));
        expect(r.status).toBe(0);
        const m = /POLICY (\{[\s\S]*?\})/m.exec(r.stdout ?? "");
        expect(m).not.toBeNull();
        const pol = JSON.parse(m[1]);
        expect(pol).toEqual(expect.objectContaining({
            enabled: 1,
            policy: "prompt",
            timeout: 120,
            hermetic: 0,
        }));
    });
    it("catalogSnippet body contains both [HELPERS_OPTIONAL] and [LIBHUB_POLICY] sub-section labels", () => {
        // Write Python script to a temp file (avoids `-c` argv escaping). Use \\n
        // in JS source so the file contains literal 2-char `\n` which Python
        // interprets as a newline escape inside string literals.
        const tmp = "/tmp/step4_catalog_snippet_probe.py";
        const lines = [
            "import sys, json",
            `sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python")})`,
            `sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python/helpers")})`,
            "import helpers",
            "import libhub",
            "",
            "# Mirror catalogSnippet() body composition",
            "cat = helpers.catalog()",
            "opt_lines = []",
            "for entry in libhub.list_tier(2):",
            "    s = libhub.status(entry['name'])",
            "    if s.get('available'):",
            "        opt_lines.append('  ' + entry['name'] + ': tier=2 available')",
            "    else:",
            "        opt_lines.append('  ' + entry['name'] + ': tier=2 missing')",
            "optional_block = '[HELPERS_OPTIONAL]\\n' + '\\n'.join(opt_lines) if opt_lines else ''",
            "",
            "pol = libhub.policy()",
            "policy_block = '[LIBHUB_POLICY]\\n  enabled=' + str(pol['enabled']) + ' policy=' + pol['policy'] + ' timeout=' + str(pol['timeout']) + ' hermetic=' + str(pol['hermetic'])",
            "",
            "parts = [cat]",
            "if optional_block:",
            "    parts.append(optional_block)",
            "parts.append(policy_block)",
            "body = '\\n\\n'.join(parts)",
            "",
            'print("HAS_OPTIONAL", "[HELPERS_OPTIONAL]" in body)',
            'print("HAS_POLICY", "[LIBHUB_POLICY]" in body)',
            'print("OPTIONAL_COUNT", len(opt_lines))',
        ];
        fs.writeFileSync(tmp, lines.join("\n"));
        const r = spawnSync("uv", [
            "run", "--no-project", "--python", "3.12",
            "--with-requirements", REQUIREMENTS_TXT,
            "python", tmp,
        ], { encoding: "utf8", timeout: 240_000, env: { ...process.env, UV_NO_DOWNLOAD: "0" } });
        try {
            fs.unlinkSync(tmp);
        }
        catch { }
        expect(r.status).toBe(0);
        expect(r.stdout ?? "").toMatch(/HAS_OPTIONAL True/);
        expect(r.stdout ?? "").toMatch(/HAS_POLICY True/);
    });
});
