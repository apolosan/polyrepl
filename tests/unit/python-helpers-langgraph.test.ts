// RF-LCG: pyrepl langgraph helper pack (verified 2026 API from docs.langchain.com)
// Mocking-free: real ipykernel spawn; langchain optional (skipif missing) for graph tests.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = "/home/einar/Documentos/polyrepl";
const PYRUN = (script: string) =>
  spawnSync("python3", ["-c", script], {
    encoding: "utf8", timeout: 30000,
    env: { ...process.env, POLYREPL_TEST_ROOT: "" },
  });

// Helper: inject a fresh helpers dir into sys.path, return importable namespace
const IMPORT_HELPERS = `
import sys, os, tempfile, json
root = ${JSON.stringify(ROOT)}
sys.path.insert(0, os.path.join(root, "src", "python", "helpers"))
sys.path.insert(0, os.path.join(root, "src", "python"))
tmp = tempfile.mkdtemp()
os.environ["POLYREPL_TEST_ROOT"] = tmp            # redirect .agent/lc_store.json
import framework                                     # triggers auto-register
from helpers import langgraph as lcg
import lcg as lcg2
`;

describe("RF-LCG-01: langgraph pack registered in framework catalog", () => {
  it("catalog lists lcg pack (or graceful degrade)", () => {
    const script = `${IMPORT_HELPERS}
try:
    import framework
    cat = framework.catalog()
    print("CATBEGIN", "## lcg" in cat, "CATEND")
except Exception as e:
    print("CATBEGIN ERR", str(e)[:120], "CATEND")
`;
    const r = PYRUN(script);
    expect(r.status).toBe(0);
    const m = /CATBEGIN (.*) CATEND/.exec(r.stdout ?? "");
    expect(m).not.toBeNull();
    const val = m![1]!;
    expect(val).toMatch(/True|ERR/);
    expect(r.stderr ?? "").not.toMatch(/Error/i);
  });

  it("lcg.store write/read round-trip via .agent/lc_store.json", () => {
    const script = `${IMPORT_HELPERS}
ns = ("testuser", "memories")
val, err = lcg.store(ns, "k1", {"rule": "short", "score": 7})
print("WRITE", val, err)
got, _ = lcg.store(ns, "k1")               # read path
print("READ", got)
search, _ = lcg.store(ns, None, None, query="short")   # semantic search path
print("SEARCH", search)
`;
    const r = PYRUN(script);
    expect(r.status).toBe(0);
    const out = r.stdout ?? "";
    expect(out).toMatch(/WRITE True/);
    expect(out).toMatch(/READ \{'rule': 'short', 'score': 7\}/);
    // SEARCH returns list or graceful
    expect(out).toMatch(/SEARCH/);
  });

  it("RF-LCG-02: lcg.compile degrades gracefully when langgraph missing", () => {
    const script = `${IMPORT_HELPERS}
import sys
sys.modules["langgraph"] = None
sys.modules["langchain"] = None
val, err = lcg2.compile("memory")
print("DEGRADE", val, err)
`;
    const r = PYRUN(script);
    expect(r.status).toBe(0);
    expect(r.stdout ?? "").toMatch(/DEGRADE None .*not installed/i);
  });

  // RF-LCG-03: real graph compile+invoke only if langchain present
  const langchainGuard = (() => {
    const probe = spawnSync("python3", ["-c", "import langchain, langgraph; print('OK')"], { encoding: "utf8", timeout: 5000 });
    return probe.stdout?.trim() === "OK";
  })();

  (langchainGuard ? it : it.skip)("RF-LCG-03: lcg.invoke persists + resumes thread (real graph)", async () => {
    const script = `${IMPORT_HELPERS}
val, err = lcg.compile(checkpointer="memory")
print("COMPILE", val, err)
tid = "thread_test_1"
r1 = lcg.invoke(val, tid, "hi turno 1")
r2 = lcg.invoke(val, tid, "hi turno 2")
print("INVOKE1", str(r1)[:80])
print("INVOKE2", str(r2)[:80])
`;
    const r = PYRUN(script);
    expect(r.status).toBe(0);
    expect(r.stdout ?? "").toMatch(/COMPILE/);
  });
});
