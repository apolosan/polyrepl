// RF-310 + RF-320: AGENT_STATE key policy — reject uninformative names.
// Numeric suffixes ("_2", "_14") provide ordering but no semantic content.
// Validation must reject any key ending in "_<pure-digits>" so agents
// cannot create opaque sequence markers like "ran_tests_2".
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
const PY = `${process.cwd()}/src/python`;
function runPy(code) {
    const r = spawnSync("python3", ["-c", `import sys; sys.path.insert(0, "${PY}"); ${code}`], { encoding: "utf8" });
    return { stdout: r.stdout ?? "", stderr: r.stderr ?? "", status: r.status ?? -1 };
}
describe("AGENT_STATE key policy — reject numeric-suffix names (RF-310..RF-314)", () => {
    // RF-310: validate_key REJECTS keys ending in pure-digit suffix.
    it("RF-310: validate_key rejects 'ran_tests_2' (pure-digit suffix)", () => {
        const r = runPy(`import json; from helpers import state; print(json.dumps(state.validate_key("ran_tests_2")))`);
        expect(r.status).toBe(0);
        const out = JSON.parse(r.stdout.trim());
        expect(out.valid).toBe(false);
        expect(out.reason).toMatch(/numeric_suffix|no_semantic_context/);
    });
    it("RF-310: validate_key rejects 'ran_backend_python_14'", () => {
        const r = runPy(`import json; from helpers import state; print(json.dumps(state.validate_key("ran_backend_python_14")))`);
        const out = JSON.parse(r.stdout.trim());
        expect(out.valid).toBe(false);
        expect(out.reason).toMatch(/numeric_suffix|no_semantic_context/);
    });
    it("RF-310: validate_key rejects 'fix_rf93_2' (collision-style counter)", () => {
        const r = runPy(`import json; from helpers import state; print(json.dumps(state.validate_key("fix_rf93_2")))`);
        const out = JSON.parse(r.stdout.trim());
        expect(out.valid).toBe(false);
    });
    // Backward compatibility: keys WITHOUT numeric suffixes remain valid.
    it("RF-310: validate_key accepts descriptive keys (regression guard)", () => {
        const cases = [
            "ran_lua_version",
            "fix_rf310_pyrepl_dump_resilience",
            "analysis_session_polyrepl_scope",
            "feat_rlm_chunking_overlap",
            "ran_lua_memory_reg_v2", // v2 is descriptive, not a counter
            "fix_rf93_pyrepl_preview_header",
        ];
        for (const k of cases) {
            const r = runPy(`import json; from helpers import state; print(json.dumps(state.validate_key("${k}")))`);
            const out = JSON.parse(r.stdout.trim());
            expect(out.valid, `expected '${k}' to be valid, got ${JSON.stringify(out)}`).toBe(true);
        }
    });
    // RF-311: state.set() REJECTS invalid keys with a clear error.
    it("RF-311: state.set raises ValueError on invalid key 'ran_tests_2'", () => {
        const r = runPy(`from helpers import state
try:
    state.set("ran_tests_2", True)
    print("NO_RAISE")
except ValueError as e:
    print("RAISED:" + str(e))
`);
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("RAISED:");
        expect(r.stdout).not.toContain("NO_RAISE");
    });
    it("RF-311: state.set accepts a descriptive key (regression guard)", () => {
        const r = runPy(`from helpers import state
import AGENT_STATE_setup
state.set("fix_rf311_pyrepl_envelope_display_limit_test", True)
print("OK:" + str(state.get("fix_rf311_pyrepl_envelope_display_limit_test")))
`.replace("import AGENT_STATE_setup", "")); // strip non-existent import
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("OK:True");
    });
    // RF-312: set_smart also rejects with (None, err).
    it("RF-312: set_smart returns (None, err) for invalid key", () => {
        const r = runPy(`from helpers import state
result = state.set_smart("ran_tests_2", True)
print("REJECTED:" + str(result[0] is None) + "|" + str(result[1] is not None))
`);
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("REJECTED:True|True");
    });
    // RF-313: collision handling in context_register does NOT produce numeric suffixes.
    it("RF-313: context_register on a collision generates a non-numeric unique key", () => {
        const r = runPy(`from helpers import state
state.set("context", {"intent": "first", "body_hash": "a"*32})
# Force a collision by manually registering twice with the same intent
import json
state.set_smart("analysis_session_polyrepl_scope", {"intent": "topic A", "body_hash": "b"*32})
result = state.context_register({"intent": "topic A second time", "body": "test body", "meta": {}}, {"rf": "RF-313"})
print("KEY:" + result[0]["key"])
`);
        expect(r.status).toBe(0);
        // Key must NOT end in "_<digits>" — must be descriptive
        const m = r.stdout.match(/KEY:([a-z0-9_]+)/);
        expect(m).not.toBeNull();
        const key = m[1];
        expect(key).not.toMatch(/_\d+$/);
    });
});
