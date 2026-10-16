// tests/integration/js-helpers-canonical.test.ts
// RF-HELPER-PARITY / RNF-JSH-04: robust native argument coercion and error
// handling for the canonical JS helpers. Regression battery for the reported
// "sh.run(timeout) always returns 124" and "psutil.list_processes throws a
// TypeError when the process table is unreadable" defects.
import { describe, expect, it } from "vitest";
import { withBridge } from "../helpers/js-bridge-harness";

async function turn(code: string): Promise<{ kind: string; value: unknown; payload: string }> {
  return withBridge(async (b) => {
    const r = await b.send(code);
    let value: unknown;
    try { value = JSON.parse(r.payload); } catch { value = undefined; }
    return { kind: r.kind, value, payload: r.payload };
  });
}

describe("RF-HELPER-PARITY (JS): canonical helper robustness", () => {
  it("sh.run accepts a numeric-string timeout from the host-call channel", async () => {
    const r = await turn(
      "const [out, code] = helpers.sh.run({ cmd: 'echo coerced', timeout_ms: '5000' }); JSON.stringify([out.trim(), code])",
    );
    expect(r.kind).toBe("OK");
    expect(r.value).toEqual(["coerced", 0]);
  });

  it("sh.run accepts the Lua/Python options-object positional shape", async () => {
    const r = await turn(
      "const [out, code] = helpers.sh.run('echo opts', { timeout_ms: 5000 }); JSON.stringify([out.trim(), code])",
    );
    expect(r.kind).toBe("OK");
    expect(r.value).toEqual(["opts", 0]);
  });

  it("sh.run reports a real timeout as exit code 124", async () => {
    const r = await turn(
      "const [, code] = helpers.sh.run({ cmd: 'sleep 5; echo late', timeout_ms: 300 }); JSON.stringify(code)",
    );
    expect(r.kind).toBe("OK");
    expect(r.value).toBe(124);
  });

  it("psutil.list_processes returns a process list or a clean tuple (never a throw)", async () => {
    const r = await turn(
      "const list = helpers.psutil.list_processes({ limit: 4 }); JSON.stringify([Array.isArray(list), Array.isArray(list) && list.length > 0 ? typeof list[0].pid : (list[0] === null && typeof list[1] === 'string')])",
    );
    expect(r.kind).toBe("OK");
    const [isArray, shape] = r.value as [boolean, unknown];
    expect(isArray).toBe(true);
    expect(shape === "number" || shape === true).toBe(true);
  });
});
