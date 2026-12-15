// RF-201 fix: state.context_* helpers MUST be registered in the framework
// catalog so the agent can discover them via helpers.list() / helpers.help() /
// the [HELPERS] envelope. The 4 functions (context_register, context_recover,
// context_keys, context_decompress) are intentionally defined in state.py as
// public API; failing to register them is a regression blindspot — the agent
// would never know these helpers exist. RED before the framework.py fix.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
const ROOT = process.cwd();
const PYRUN = (script) => spawnSync("python3", ["-c", script], {
    encoding: "utf8", timeout: 30000,
    env: { ...process.env, POLYREPL_TEST_ROOT: "" },
});
const IMPORT_FRAMEWORK = `
import sys, os
root = ${JSON.stringify(ROOT)}
sys.path.insert(0, os.path.join(root, "src", "python", "helpers"))
sys.path.insert(0, os.path.join(root, "src", "python"))
import framework
`;
describe("RF-201 state context helpers MUST be registered in framework catalog", () => {
    const EXPECTED = [
        "state.context_register",
        "state.context_recover",
        "state.context_keys",
        "state.context_decompress",
    ];
    it.each(EXPECTED)("helpers.list() includes %s", (fq) => {
        const fqLiteral = JSON.stringify(fq);
        const script = `${IMPORT_FRAMEWORK}
names = framework.list_helpers()
print("HAS", str(${fqLiteral} in names), "FQ", ${fqLiteral})
`;
        const r = PYRUN(script);
        expect(r.status).toBe(0);
        expect(r.stdout ?? "").toContain("HAS True");
        expect(r.stdout ?? "").toContain(`FQ ${fq}`);
    });
    it("helpers.help('state.context_register') returns a non-empty docstring", () => {
        const script = `${IMPORT_FRAMEWORK}
try:
    doc = framework.help("state.context_register")
    print("DOCBEGIN", doc[:40], "DOCEND")
except Exception as e:
    print("DOCBEGIN ERR", str(e)[:120], "DOCEND")
`;
        const r = PYRUN(script);
        expect(r.status).toBe(0);
        expect(r.stdout ?? "").toMatch(/DOCBEGIN (?!ERR)/);
        expect(r.stdout ?? "").not.toContain("helper state.context_register not registered");
    });
    it("state.context_register is callable and returns a non-error result", () => {
        const script = `${IMPORT_FRAMEWORK}
import helpers.state as st
result = st.context_register({"topic": "RF-201 sanity check"})
print("CTXREG", type(result).__name__, repr(result)[:200])
`;
        const r = PYRUN(script);
        expect(r.status).toBe(0);
        expect(r.stdout ?? "").toContain("CTXREG");
    });
});
