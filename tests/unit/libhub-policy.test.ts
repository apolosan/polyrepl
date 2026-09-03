// RF-433/434/437/438: libhub policy reads env vars with documented defaults.
// sys.path only adds src/python/ (NOT src/python/helpers/) to avoid the helpers/json.py
// pack shadowing the stdlib json module.
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { describe, expect, it } from "vitest";

const ROOT = "/home/einar/Documentos/polyrepl";

function pyWithEnv(src: string, env: Record<string, string> = {}): SpawnSyncReturns<string> {
  return spawnSync("python3", ["-c", src], {
    encoding: "utf8",
    timeout: 30_000,
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      POLYREPL_TEST_ROOT: "",
      ...env,
    },
  });
}

const IMPORT_HELPERS = `
import sys, os, json
sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python")})
import libhub
`;

describe("RF-433: libhub.policy() reads env vars and exposes documented fields", () => {
  it("defaults match the plan: enabled=1, policy=prompt, timeout=120, hermetic=0", () => {
    const r = pyWithEnv(`${IMPORT_HELPERS}
import json
p = libhub.policy()
print("POLICY", json.dumps(p))
`);
    expect(r.status).toBe(0);
    const m = /POLICY (\{.*\})/.exec(r.stdout ?? "");
    expect(m).not.toBeNull();
    const p = JSON.parse(m![1]!);
    expect(p).toEqual(
      expect.objectContaining({
        enabled: 1,
        policy: "prompt",
        timeout: 120,
        hermetic: 0,
      }),
    );
  });

  it("PYREPL_LIBHUB_POLICY=off is honored by ensure() — no pip invocation", () => {
    const r = pyWithEnv(
      `${IMPORT_HELPERS}
import json
result = libhub.ensure("rich", tier=2)
print("RESULT", json.dumps(result))
`,
      { PYREPL_LIBHUB_POLICY: "off" },
    );
    expect(r.status).toBe(0);
    const m = /RESULT (\[[\s\S]*?\])/m.exec(r.stdout ?? "");
    expect(m).not.toBeNull();
    const result = JSON.parse(m![1]!);
    expect(result).toEqual([false, "policy_off"]);
  });

  it("PYREPL_LIBHUB_HERMETIC=1 raises immediately for missing packages", () => {
    const r = pyWithEnv(
      `${IMPORT_HELPERS}
import json
try:
    result = libhub.ensure("this-package-does-not-exist-xyz123", tier=2)
    print("RESULT", json.dumps(result))
except RuntimeError as e:
    print("RAISED", json.dumps({"cls": "RuntimeError", "msg": str(e)[:120]}))
except Exception as e:
    print("OTHER", json.dumps({"cls": type(e).__name__, "msg": str(e)[:120]}))
`,
      { PYREPL_LIBHUB_HERMETIC: "1" },
    );
    expect(r.status).toBe(0);
    expect(r.stdout ?? "").toMatch(/^RAISED /);
  });

  it("PYREPL_LIBHUB_ENABLED=0 (kill switch) refuses all installs", () => {
    const r = pyWithEnv(
      `${IMPORT_HELPERS}
import json
result = libhub.ensure("rich", tier=2)
print("RESULT", json.dumps(result))
`,
      { PYREPL_LIBHUB_ENABLED: "0" },
    );
    expect(r.status).toBe(0);
    const m = /RESULT (\[[\s\S]*?\])/m.exec(r.stdout ?? "");
    expect(m).not.toBeNull();
    const result = JSON.parse(m![1]!);
    expect(result).toEqual([false, "disabled"]);
  });
});
