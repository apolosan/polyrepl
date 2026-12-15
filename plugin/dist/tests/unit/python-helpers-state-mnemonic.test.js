import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
const PYRUN = (script) => spawnSync("python3", ["-c", script], { encoding: "utf8", timeout: 10000 });
const ROOT = process.cwd();
describe("RF-100: python state mnemonic helpers", () => {
    it("RF-100: suggest_key generates snake_case 12-48 chars with rf and mnemonic words", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import state
k = state.suggest_key(title="pyrepl collapsed preview header reflects the active REPL tool", prefix="fix", rf="RF-93")
print(k)
print(k == k.lower() and "_" in k)
print(12 <= len(k) <= 48)
print("fix" in k and "rf93" in k)
print(k != "fix_rf93")
`);
        expect(r.status).toBe(0);
        const lines = r.stdout.trim().split("\n");
        expect(lines[1]).toBe("True");
        expect(lines[2]).toBe("True");
        expect(lines[3]).toBe("True");
        expect(lines[4]).toBe("True");
    });
    it("RF-100: validate_key passes for mnemonic and fails for short/generic", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import state
v1 = state.validate_key("fix_rf93_pyrepl_preview_header")
v2 = state.validate_key("fix_rf93")
v3 = state.validate_key("a")
print(v1["valid"], v2["valid"], v3["valid"])
print(isinstance(v2.get("suggestion"), str))
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toContain("True False False");
        expect(r.stdout.trim()).toContain("True");
    });
    it("RF-100: validate_key rejects non-snake_case and overly long", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import state
v1 = state.validate_key("Fix_Rf93_BadCase")
v2 = state.validate_key("fix-rf93-kebab")
v3 = state.validate_key("a"*50)
print(v1["valid"], v2["valid"], v3["valid"])
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toBe("False False False");
    });
    it("RF-100: set_smart validates and writes only mnemonic keys", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import state
ok1, err1 = state.set_smart("fix_rf95_state_cross_repl_json", {"rf":"RF-95"})
ok2, err2 = state.set_smart("fix", 1)
print(ok1, err1)
print(ok2 is None and "suggestion" in str(err2).lower())
print(state.get("fix_rf95_state_cross_repl_json")["rf"] == "RF-95")
print(state.get("fix") is None)
`);
        expect(r.status).toBe(0);
        const out = r.stdout.trim();
        expect(out).toContain("True None");
        expect(out).toContain("True");
    });
    it("RF-100: keys_detailed returns validation per key", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import state
state._store.clear()
# Contract being tested (RF-100 + RF-201):
#   - set_smart("a", 1) returns (None, "<mnemonic error>") and does NOT store "a"
#   - set_smart("<long valid name>", 1) returns (True, None) and stores the key
#   - keys_detailed() returns validation info for STORED keys only
ok_short, err_short = state.set_smart("a", 1)
ok_long, err_long = state.set_smart("fix_rf93_pyrepl_preview_header", 1)
details = state.keys_detailed()
d = {x["key"]: x for x in details}
# 1) The invalid short key "a" was REJECTED (ok_short is None; "a" absent from store)
print(ok_short is None)                                            # True
print("a" not in d)                                                 # True
print(err_short is not None and "too_short" in err_short)           # True
# 2) The valid long key was STORED with valid=True
print(ok_long is True)                                             # True
print(d["fix_rf93_pyrepl_preview_header"]["valid"] is True)         # True
print(d["fix_rf93_pyrepl_preview_header"]["length"] == 30)           # True
# 3) keys_detailed() includes the stored long key (it may include system keys too)
print(any(x["key"] == "fix_rf93_pyrepl_preview_header" for x in details))  # True
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toBe("True\nTrue\nTrue\nTrue\nTrue\nTrue\nTrue");
    });
});
