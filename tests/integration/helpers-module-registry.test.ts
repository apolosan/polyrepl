// RF-47: helper packs must be require-able modules inside the REPL,
// identical to their injected globals (single instance, no duplicate state).
// Before RF-47, require("helpers") failed: no package.preload entry, no
// package.loaded entry, and package.path does not include src/lua.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LuaReplSession } from "../../src/repl/session.js";

// @slow: real lua subprocess per test (~30-80ms) — legitimate subprocess integration case.

let root: string;
let session: LuaReplSession | null = null;

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-reg-"));
  session = await LuaReplSession.start({ projectRoot: root });
});
afterEach(() => {
  session?.kill();
  session = null;
  fs.rmSync(root, { recursive: true, force: true });
});

const run = (code: string) => session!.execute(code, { timeoutMs: 5000 });

describe("helper module registry (RF-47)", () => {
  it("RF-47: require('helpers') resolves to the same table as the helpers global", async () => {
    const r = await run(
            `local ok, mod = pcall(require, 'helpers')\n` +
      `return tostring(ok and mod == helpers), tostring(type(mod.list) == 'function')`,
    );
    expect(r.ok && r.returns).toEqual(["true", "true"]);
  });

  it("RF-47: every category pack is require-able and identical to its global", async () => {
    const r = await run(
      `local names = {'fs','sh','json','text','web','mcp','state','time','path','vcs','proc'}\n` +
      `local out = {}\n` +
      `for _, n in ipairs(names) do\n` +
      `  local ok, mod = pcall(require, n)\n` +
      `  out[#out + 1] = tostring(ok and mod == _G[n])\n` +
      `end\n` +
      `return table.concat(out, ',')`,
    );
    expect(r.ok && r.returns).toEqual(["true,true,true,true,true,true,true,true,true,true,true"]);
  });

  it("RF-47: repeated require returns the cached instance (no duplicate state)", async () => {
    const r = await run(
      `local a = require('fs')\n` +
      `local b = require('fs')\n` +
      `local c = require('helpers')\n` +
      `return tostring(a == b), tostring(c.AGENT_STATE == nil)`,
    );
    expect(r.ok && r.returns).toEqual(["true", "true"]);
  });
});
