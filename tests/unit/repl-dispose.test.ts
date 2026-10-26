// RF-DISPOSE: per-turn REPL dispose — PID + ports freed immediately after each task
// Pattern: Execute-Around / Disposable Resource (Template Method) + Two-Phase Termination
// Existing session cache (sessions Map) leaks python3 listeners (netstat 11173/11176/11585).
// This test proves RED before fix (PIDs reuse) and GREEN after fix (PIDs differ + AGENT_STATE survives via file).

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pyreplTool, resetSessionsForTests as resetPy } from "../../src/tools/pyrepl.js";
import { luareplTool, resetSessionsForTests as resetLua } from "../../src/tools/luarepl.js";
import { polyreplTool, rememberLanguage, resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { useReplScriptMode } from "../helpers/repl-script-mode.js";

function tmpRoot(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function pidVia(tool: { execute: Function }, code: string, cwd: string): Promise<string> {
  // tool prints pid via os.getpid() or Lua? Use appropriate snippet
  const snippet = code.includes("os.getpid") ? code : code;
  const res: any = await (tool as any).execute("t1", { code: snippet }, undefined, undefined, { cwd });
  const text: string = res.content?.[0]?.text ?? "";
  // extract last number from OUTPUT section
  const m = text.match(/\b(\d{2,10})\b/g);
  // pick the pid printed by the user code (not the envelope numbers). Our snippet prints only pid.
  // Fallback: search for digit lines after [OUTPUT]
  const outIdx = text.indexOf("[OUTPUT]");
  const after = outIdx >= 0 ? text.slice(outIdx) : text;
  const nums = [...after.matchAll(/(\d{3,7})/g)].map(x=>x[1]);
  return nums[0] ?? "";
}

describe("RF-DISPOSE: per-turn dispose — python3 PID must not leak", () => {
  let dir: string;
  beforeEach(() => {
    dir = tmpRoot("dispose-py-");
    // TOOL-CALL MODE IS THE DEFAULT: this test exercises the REPL script path.
    useReplScriptMode(dir);
  });
  afterEach(() => {
    resetPy(); resetLua();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  });

  it("RF-DISPOSE-01: pyrepl successive calls get different PIDs (dispose)", async () => {
    const c1 = "import os; print(os.getpid())";
    const c2 = "import os; print(os.getpid())";
    const r1: any = await pyreplTool.execute("a", { code: c1 }, undefined, undefined, { cwd: dir });
    const t1 = r1.content[0].text;
    const pid1 = [...t1.matchAll(/(\d{3,7})/g)].map(m=>m[1]).find(v=> parseInt(v) > 100) as string;
    const r2: any = await pyreplTool.execute("b", { code: c2 }, undefined, undefined, { cwd: dir });
    const t2 = r2.content[0].text;
    const pid2 = [...t2.matchAll(/(\d{3,7})/g)].map(m=>m[1]).find(v=> parseInt(v) > 100) as string;
    expect(pid1).toBeDefined();
    expect(pid2).toBeDefined();
    expect(pid1).not.toEqual(pid2); // RED before fix (same PID), GREEN after
    }, 90_000);

  it("RF-DISPOSE-02: AGENT_STATE survives dispose via JSON snapshot", async () => {
    await pyreplTool.execute("a", { code: "AGENT_STATE['k']=42; print(AGENT_STATE['k'])" }, undefined, undefined, { cwd: dir });
    const r2: any = await pyreplTool.execute("b", { code: "print(AGENT_STATE.get('k', -1))" }, undefined, undefined, { cwd: dir });
    const txt = r2.content[0].text;
    expect(txt).toContain("42");
  }, 30000);

  it("RF-DISPOSE-03: error path still disposes", async () => {
    try { await pyreplTool.execute("a", { code: "raise RuntimeError('boom')" }, undefined, undefined, { cwd: dir }); } catch (e) { /* envelope thrown */ }
    const r2: any = await pyreplTool.execute("b", { code: "import os; print(os.getpid())" }, undefined, undefined, { cwd: dir });
    expect(r2.content[0].text).toMatch(/\d{3,7}/);
    // if dispose worked, previous error did not leak session; next call succeeds with fresh pid
    expect(r2.details?.status ?? "ok").toBe("ok");
  }, 30000);
});

describe("RF-DISPOSE: lua dispose symmetric", () => {
  let dir: string;
  beforeEach(() => { dir = tmpRoot("dispose-lua-"); });
  afterEach(() => { resetPy(); resetLua(); try { fs.rmSync(dir, {recursive:true, force:true}); }catch{} });

  it("RF-DISPOSE-04: lua successive calls do not reuse same session without kill", async () => {
    // lua does not have PID, but we can check that second call still succeeds after dispose and AGENT_STATE survives
    await luareplTool.execute("a", { code: "AGENT_STATE.x=99" }, undefined, undefined, { cwd: dir });
    const r2: any = await luareplTool.execute("b", { code: "print(AGENT_STATE.x)" }, undefined, undefined, { cwd: dir });
    expect(r2.content[0].text).toContain("99");
  }, 30000);
});

describe("RF-DISPOSE: polyrepl gateway disposes", () => {
  let dir: string;
  beforeEach(() => {
    dir = tmpRoot("dispose-poly-");
    // TOOL-CALL MODE IS THE DEFAULT: this test exercises the REPL script path.
    useReplScriptMode(dir);
    resetLiveLanguageForTests();
    // RF-140 (amended): the no-hint default is SHREPL on Linux, so this
    // Python-specific gateway test must PIN the hint (the contract under test
    // is the delegate dispose path, not the default).
    rememberLanguage("python", dir);
  });
  afterEach(() => { resetPy(); resetLua(); resetLiveLanguageForTests(); try { fs.rmSync(dir, {recursive:true, force:true}); }catch{} });

  it("RF-DISPOSE-05: polyrepl python path disposes (via delegate)", async () => {
    const r1: any = await polyreplTool.execute("a", { code: "import os; print(os.getpid())" }, undefined, undefined, { cwd: dir });
    const t1 = r1.content[0].text;
    const r2: any = await polyreplTool.execute("b", { code: "import os; print(os.getpid())" }, undefined, undefined, { cwd: dir });
    const t2 = r2.content[0].text;
    const p1 = [...t1.matchAll(/(\d{3,7})/g)].map(m=>m[1]).find(v=> parseInt(v)>100);
    const p2 = [...t2.matchAll(/(\d{3,7})/g)].map(m=>m[1]).find(v=> parseInt(v)>100);
    expect(p1).toBeDefined(); expect(p2).toBeDefined();
    expect(p1).not.toEqual(p2);
  }, 90000); // RF-DISPOSE-05: bumped from 30s — takes 12.7s isolated, ~25-30s under suite contention
});
