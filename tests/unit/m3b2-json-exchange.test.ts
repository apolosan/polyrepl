// RF-93/RF-94 (M3b2): canonical JSON exchange + merge-on-restore with mtime LWW.
// The dumpSnippet (M3b) calls PYREPL_JSON_DUMP when jsonPath is provided; restoreSnippet
// merges the JSON keys (with jsonWins controlling same-key resolution) into AGENT_STATE.
import { describe, expect, it } from "vitest";
import { PythonBackend, type PythonProbeResult } from "../../src/repl/backend-python.js";

const probeOk = (mode: PythonProbeResult["mode"]): PythonProbeResult => ({
  bin: "/usr/bin/python3",
  version: "3.13.2",
  args: ["-i"],
  mode,
});

describe("PythonBackend JSON exchange (RF-93/RF-94)", () => {
  it("RF-93: dumpSnippet emits the PYREPL_JSON_DUMP call when opts.jsonPath is given", () => {
    const b = new PythonBackend();
    const s = b.dumpSnippet("/p/snap.py", "abc1", { jsonPath: "/p/agent_state.json" });
    expect(s).toContain("PYREPL_JSON_DUMP");
    expect(s).toContain("/p/agent_state.json");
    expect(s).toContain("PYREPL_DUMP");
  });

  it("RF-93: dumpSnippet omits the JSON line when opts.jsonPath is absent (native-only)", () => {
    const b = new PythonBackend();
    const s = b.dumpSnippet("/p/snap.py", "abc1");
    expect(s).toContain("PYREPL_DUMP");
    expect(s).not.toContain("PYREPL_JSON_DUMP");
  });

  it("RF-94: restoreSnippet merges JSON keys under jsonWins=true (JSON wins on conflict)", () => {
    const b = new PythonBackend();
    const s = b.restoreSnippet("/p/snap.py", "abc1", { jsonPath: "/p/agent_state.json", jsonWins: true });
    expect(s).toContain("PYREPL_RESTORE");
    expect(s).toContain("/p/snap.py");
    expect(s).toContain("/p/agent_state.json");
    expect(s).toContain("True");
  });

  it("RF-94: restoreSnippet leaves native untouched when only jsonPath given (jsonWins default false)", () => {
    const b = new PythonBackend();
    const s = b.restoreSnippet("/p/snap.py", "abc1", { jsonPath: "/p/agent_state.json" });
    expect(s).toContain("PYREPL_RESTORE");
    expect(s).not.toContain("True");
    // jsonWins defaults to False (json path present, JSON does NOT win on conflict)
    expect(s).toContain("False");
  });
});
