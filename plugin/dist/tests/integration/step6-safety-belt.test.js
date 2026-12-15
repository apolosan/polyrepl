// RF-438/450 (Step 6): the safety belt in helpers.ast_engine MUST reliably
// detect dangerous operations (os.system, subprocess.Popen, shutil.rmtree) and
// enforce execution limits. This test covers happy paths (safe code runs),
// danger detection (hostile code is rejected BEFORE exec), and limit
// enforcement (infinite loops are aborted).
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
const ROOT = process.cwd();
const REQUIREMENTS_TXT = `${ROOT}/src/python/requirements.txt`;
function pyWithUv(src) {
    return spawnSync("uv", [
        "run", "--no-project", "--python", "3.12",
        "--with-requirements", REQUIREMENTS_TXT,
        "python", "-c", src,
    ], { encoding: "utf8", timeout: 240_000, env: { ...process.env, UV_NO_DOWNLOAD: "0" } });
}
describe("RF-438/450: helpers.ast_engine safety belt", () => {
    it("safe_eval runs safe code and captures the return value", () => {
        const r = pyWithUv(`
import sys, json
sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python")})
sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python/helpers")})
from helpers import ast_engine
result = ast_engine.safe_eval("2 + 3 * 4")
print("RESULT", json.dumps(result))
print("HAS_OUTPUT", "output" in result)
print("HAS_ERROR", "error" in result)
print("ERROR", repr(result.get("error")))
`);
        expect(r.status).toBe(0);
        const m = /RESULT (\{.*\})/s.exec(r.stdout ?? "");
        expect(m).not.toBeNull();
        const result = JSON.parse(m[1]);
        expect(result.output).toBe(14);
        expect(result.error).toBeNull();
    });
    it("safe_eval rejects os.system BEFORE exec (pre-execution static scan)", () => {
        const r = pyWithUv(`
import sys, json
sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python")})
sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python/helpers")})
from helpers import ast_engine
try:
    result = ast_engine.safe_eval("import os; os.system('echo HACKED')")
    print("NO_RAISE", json.dumps(result))
except ast_engine.SafetyError as e:
    print("RAISED", str(e))
except Exception as e:
    print("OTHER", type(e).__name__, str(e))
`);
        expect(r.status).toBe(0);
        expect(r.stdout ?? "").toMatch(/^RAISED /);
        expect(r.stdout ?? "").toContain("os.system");
    });
    it("safe_eval rejects subprocess.Popen / rmtree / unlink before exec", () => {
        const r = pyWithUv(`
import sys, json
sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python")})
sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python/helpers")})
from helpers import ast_engine
dangerous_codes = [
    "import subprocess; subprocess.Popen(['echo', 'HACKED'])",
    "import shutil; shutil.rmtree('/tmp')",
    "import os; os.unlink('/etc/passwd')",
]
results = []
for code in dangerous_codes:
    try:
        ast_engine.safe_eval(code)
        results.append({"code": code[:30], "result": "NO_RAISE"})
    except ast_engine.SafetyError as e:
        results.append({"code": code[:30], "caught": str(e)[:60]})
    except Exception as e:
        results.append({"code": code[:30], "other": type(e).__name__})
print("RESULTS", json.dumps(results))
print("N_CAUGHT", sum(1 for r in results if "caught" in r))
`);
        expect(r.status).toBe(0);
        expect(r.stdout ?? "").toMatch(/N_CAUGHT 3/);
    });
    it("safe_eval aborts infinite loops via instruction-count limit", () => {
        const r = pyWithUv(`
import sys, json
sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python")})
sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python/helpers")})
from helpers import ast_engine
try:
    result = ast_engine.safe_eval("while True: pass", max_instructions=500)
    print("NO_RAISE", json.dumps(result))
except ast_engine.SafetyError as e:
    print("RAISED", str(e)[:80])
except Exception as e:
    print("OTHER", type(e).__name__, str(e)[:80])
`);
        expect(r.status).toBe(0);
        expect(r.stdout ?? "").toMatch(/^RAISED /);
        expect(r.stdout ?? "").toMatch(/[Ii]nstruction/);
    });
    it("SafetyError class is exposed and importable", () => {
        const r = pyWithUv(`
import sys
sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python")})
sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python/helpers")})
from helpers import ast_engine
print("HAS_SAFETY_ERROR", hasattr(ast_engine, "SafetyError"))
print("IS_EXCEPTION", issubclass(ast_engine.SafetyError, Exception))
`);
        expect(r.status).toBe(0);
        expect(r.stdout ?? "").toMatch(/HAS_SAFETY_ERROR True/);
        expect(r.stdout ?? "").toMatch(/IS_EXCEPTION True/);
    });
});
