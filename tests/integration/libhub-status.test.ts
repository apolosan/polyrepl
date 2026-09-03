// RF-435/436: libhub.status(name) checks importability and caches the result.
// sys.path adds only src/python/ to avoid helpers/json.py shadowing stdlib json.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const ROOT = "/home/einar/Documentos/polyrepl";
const REQUIREMENTS_TXT = `${ROOT}/src/python/requirements.txt`;

function pyWithUv(src: string): ReturnType<typeof spawnSync> {
  return spawnSync(
    "uv",
    [
      "run", "--no-project", "--python", "3.12",
      "--with-requirements", REQUIREMENTS_TXT,
      "python", "-c", src,
    ],
    { encoding: "utf8", timeout: 240_000, env: { ...process.env, UV_NO_DOWNLOAD: "0" } },
  );
}

describe("RF-435: libhub.status(name) probes importability", () => {
  it("status('plumbum') returns available=True under uv + locked requirements", () => {
    const r = pyWithUv(`
import sys, os, json
sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python")})
import libhub
result = libhub.status("plumbum")
print("STATUS", json.dumps(result))
`);
    expect(r.status).toBe(0);
    expect(r.stdout ?? "").toMatch(/"available":\s*true/);
  });

  it("status('__nonexistent_xyz__') returns available=False with error", () => {
    const r = pyWithUv(`
import sys, os, json
sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python")})
import libhub
result = libhub.status("__nonexistent_xyz__")
print("STATUS", json.dumps(result))
`);
    expect(r.status).toBe(0);
    expect(r.stdout ?? "").toMatch(/"available":\s*false/);
  });

  it("AGENT_STATE.libhub_status caches the first probe result (warm < 50 ms)", () => {
    const r = pyWithUv(`
import sys, os, json, time
sys.path.insert(0, ${JSON.stringify(ROOT + "/src/python")})
import libhub
libhub.status("plumbum")
t0 = time.perf_counter_ns()
result = libhub.status("plumbum")
elapsed_ms = (time.perf_counter_ns() - t0) / 1e6
print("ELAPSED_MS", f"{elapsed_ms:.3f}")
print("STATUS", json.dumps(result))
`);
    expect(r.status).toBe(0);
    const m = /ELAPSED_MS ([0-9.]+)/.exec(r.stdout ?? "");
    expect(m).not.toBeNull();
    const ms = parseFloat(m![1]!);
    expect(ms, `expected warm status < 50 ms, got ${ms} ms`).toBeLessThan(50);
  });
});
