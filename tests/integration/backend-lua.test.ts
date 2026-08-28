// RF-78 (M3a): the session constructed with an EXPLICIT backend must behave
// identically (BC-6) — the backend seam is the refactor's observable contract.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LuaBackend } from "../../src/repl/backend-lua.js";
import { LuaReplSession } from "../../src/repl/session.js";

describe("LuaReplSession with explicit LuaBackend (RF-78/BC-6)", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-bck-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("RF-78: session accepts the injected backend and uses its preamble + snapshot sink", async () => {
    const backend = new LuaBackend();
    const session = new LuaReplSession(dir, backend);
    // The seam: the session must expose the very backend instance it runs on.
    expect(session.backend).toBe(backend);
    await session.start();
    const r = await session.execute('AGENT_STATE.seam_probe = "m3a"; print("seam-ok")', { timeoutMs: 10_000 });
    expect(r.ok).toBe(true);
    expect(r.output).toContain("seam-ok");
    const snap = await session.persistSnapshot({ timeoutMs: 10_000 });
    expect(snap.path).toBe(path.join(dir, ".agent", "snapshots", "agent_state.lua"));
    expect(snap.keyCount).toBeGreaterThan(0);
    session.kill();
  });

  it("RF-03/BC-6: a value set through the backend-driven session survives crash + auto-respawn restore", async () => {
    const session = await LuaReplSession.start({ projectRoot: dir });
    await session.execute("AGENT_STATE.seam = 42", { timeoutMs: 10_000 });
    await session.persistSnapshot({ timeoutMs: 10_000 });
    session.simulateCrash();
    const r = await session.execute("return AGENT_STATE.seam", { timeoutMs: 10_000 });
    if (!r.ok) throw new Error(r.error);
    expect(r.returns).toContain("42");
    session.kill();
  });
});
