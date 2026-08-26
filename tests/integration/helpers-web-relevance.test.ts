// RF-51/RF-52: web.fetch and web.search must return genuinely useful results.
// RF-51: fetch must send a default User-Agent (many APIs/CDNs reject curl's
// bare UA) and non-2xx errors must carry status + body snippet, not a bare
// status code.
// RF-52: search must reject SERP anomaly blocks — results whose title and
// snippet contain none of the query tokens are junk (Bot-block pages).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LuaReplSession } from "../../src/repl/session.js";

// @slow: live network (GitHub API + jina/DDG search) — legitimate vendor integration case.

let root: string;
let session: LuaReplSession | null = null;

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-hweb-"));
  session = await LuaReplSession.start({ projectRoot: root });
});
afterEach(() => {
  session?.kill();
  session = null;
  fs.rmSync(root, { recursive: true, force: true });
});

const run = (code: string) => session!.execute(code, { timeoutMs: 25000 });
const returnsOf = (r: { ok: boolean; returns?: string[]; output: string }): string[] =>
  r.ok ? (r.returns ?? []) : [];

describe("web.fetch usefulness (RF-51)", () => {
  it("RF-51: fetch sends a default User-Agent — GitHub API answers without caller headers", async () => {
    const r = await run(
      `local body, err = web.fetch('https://api.github.com/repos/luvit/luv/releases/latest', { timeout = 20 })\n` +
      `if err then return 'ERR:' .. err end\n` +
      `local j, jerr = json.decode(body)\n` +
      `if jerr then return 'JSON:' .. jerr end\n` +
      `return 'OK:' .. tostring(j and j.tag_name or '')`,
    );
    expect(r.ok).toBe(true);
    expect(returnsOf(r)[0] ?? r.output).toMatch(/^OK:1\.52/);
  });

  it("RF-51: non-2xx error carries status, reason and a body snippet (not a bare code)", async () => {
    const r = await run(
      `local _, err = web.fetch('https://api.github.com/repos/luvit/luv/releases/does-not-exist-xyz', { timeout = 20 })\n` +
      `return tostring(err)`,
    );
    expect(r.ok).toBe(true);
    const err = returnsOf(r)[0] ?? r.output;
    expect(err).toMatch(/404/);
    expect(err.length).toBeGreaterThan(20);
  });
});

describe("web.search relevance (RF-52)", () => {
  it("RF-52: search returns results whose title or snippet contains a query token (no SERP junk)", async () => {
    const r = await run(
      `local res = web.search('LuaFileSystem luafilesystem release', 5)\n` +
      `if res == nil then return 'NIL' end\n` +
      `local hits = 0\n` +
      `for _, h in ipairs(res) do\n` +
      `  local s = (h.title or ''):lower() .. ' ' .. (h.snippet or ''):lower()\n` +
      `  if s:find('lua') and (s:find('filesystem') or s:find('lfs') or s:find('github')) then hits = hits + 1 end\n` +
      `end\n` +
      `return tostring(#res), tostring(hits)`,
    );
    expect(r.ok).toBe(true);
    const rets = returnsOf(r);
    const n = Number(rets[0]);
    const hits = Number(rets[1]);
    expect(n).toBeGreaterThan(0);
    expect(hits).toBeGreaterThan(0);
  });
});
