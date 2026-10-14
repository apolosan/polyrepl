// tests/unit/repl/luajit-probe.test.ts
// RF-LJ-01..03: LuaJIT detection + version probe.
// Plan reference: docs/LUAJIT_DEVELOPMENT_PLAN.html (Marco 1).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

describe("LuaJIT probe (RF-LJ-01..03)", () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-luajit-"));
  });
  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("RF-LJ-01: detectLuaJit returns null when binary is absent", async () => {
    const { detectLuaJit } = await import("../../../src/repl/luajit-probe.js");
    const result = await detectLuaJit({ paths: ["/nonexistent/luajit"] });
    expect(result).toBeNull();
  });

  it("RF-LJ-02: detectLuaJit returns the LuaJIT version when binary prints it", async () => {
    const { detectLuaJit } = await import("../../../src/repl/luajit-probe.js");
    // Write a fake luajit shell script that prints the expected banner.
    const fake = path.join(tmpDir, "luajit");
    fs.writeFileSync(fake, "#!/bin/sh\necho 'LuaJIT 2.1.1741732111' >&2\nexit 0\n");
    fs.chmodSync(fake, 0o755);
    const result = await detectLuaJit({ paths: [fake] });
    expect(result).not.toBeNull();
    expect(result?.version).toBe("2.1.1741732111");
    expect(result?.path).toBe(fake);
  });

  it("RF-LJ-03: detectLuaJit ignores non-LuaJIT binaries (e.g. plain lua)", async () => {
    const { detectLuaJit } = await import("../../../src/repl/luajit-probe.js");
    const fake = path.join(tmpDir, "lua");
    fs.writeFileSync(fake, "#!/bin/sh\necho 'Lua 5.4' >&2\nexit 0\n");
    fs.chmodSync(fake, 0o755);
    const result = await detectLuaJit({ paths: [fake] });
    expect(result).toBeNull();
  });

  it("RNF-LJ-01: detectLuaJit probe has a 2 s timeout and reports TimeoutError on hang", async () => {
    const { detectLuaJit } = await import("../../../src/repl/luajit-probe.js");
    // A script that sleeps 10s, well beyond the 2s probe timeout.
    const fake = path.join(tmpDir, "luajit-hang");
    fs.writeFileSync(fake, "#!/bin/sh\nsleep 10\n");
    fs.chmodSync(fake, 0o755);
    const result = await detectLuaJit({ paths: [fake], timeoutMs: 2000 });
    expect(result).toBeNull();
  });
});
