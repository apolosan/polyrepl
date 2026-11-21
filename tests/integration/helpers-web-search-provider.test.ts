// RF-WEBSEARCH-01/02 — web.search reaches its upstream (jina Reader over DuckDuckGo HTML, no key needed)
// with an OPTIONAL key and explains what to do when the upstream blocks it. No network: web.fetch is
// stubbed inside the real Lua session, so the test pins the request web.search builds, not the vendor.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../src/repl/session.js";

let root = "";
let session: ReplSession | null = null;
const savedKey = process.env.JINA_API_KEY;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-websearch-"));
});
afterEach(() => {
  session?.kill();
  session = null;
  fs.rmSync(root, { recursive: true, force: true });
  if (savedKey === undefined) delete process.env.JINA_API_KEY;
  else process.env.JINA_API_KEY = savedKey;
});

const start = async (key?: string): Promise<ReplSession> => {
  if (key === undefined) delete process.env.JINA_API_KEY;
  else process.env.JINA_API_KEY = key;
  session = await ReplSession.start({ projectRoot: root });
  return session;
};

const STUB = (result: string) =>
  `local seen = {}\n` +
  `_G.web.fetch = function(url, opts) seen.url = url; seen.opts = opts; ${result} end\n` +
  `local res, err = web.search('lua filesystem library', 3)\n` +
  `local auth = seen.opts and seen.opts.headers and seen.opts.headers.Authorization or 'none'\n` +
  `return auth, tostring(err), tostring(seen.url)`;

describe("RF-WEBSEARCH-01: an optional JINA_API_KEY authenticates the jina request", () => {
  it("RF-WEBSEARCH-01: with the key set the request carries Authorization: Bearer <key>", async () => {
    const s = await start("k-123");
    const r = await s.execute(STUB(`return "", "http 500"`), { timeoutMs: 20000 });
    expect(r.ok).toBe(true);
    expect((r as { returns?: string[] }).returns?.[0]).toBe("Bearer k-123");
  }, 30_000);

  it("RF-WEBSEARCH-01: without the key the request stays anonymous (no Authorization header)", async () => {
    const s = await start();
    const r = await s.execute(STUB(`return "", "http 500"`), { timeoutMs: 20000 });
    expect((r as { returns?: string[] }).returns?.[0]).toBe("none");
  }, 30_000);

  it("RF-WEBSEARCH-01: a blank key is ignored, never sent as an empty bearer", async () => {
    const s = await start("   ");
    const r = await s.execute(STUB(`return "", "http 500"`), { timeoutMs: 20000 });
    expect((r as { returns?: string[] }).returns?.[0]).toBe("none");
  }, 30_000);

  it("RF-WEBSEARCH-01: the request still goes through the jina Reader over DuckDuckGo HTML", async () => {
    const s = await start("k");
    const r = await s.execute(STUB(`return "", "http 500"`), { timeoutMs: 20000 });
    expect((r as { returns?: string[] }).returns?.[2]).toContain("https://r.jina.ai/https://html.duckduckgo.com/html/?q=");
  }, 30_000);
});

describe("RF-WEBSEARCH-02: a blocked upstream is explained with the next step", () => {
  it.each([
    ["403", "http 403: AbuseAlleviationError: Anonymous access to domain html.duckduckgo.com blocked until 03:36"],
    ["429", "http 429: Too Many Requests"],
  ])("RF-WEBSEARCH-02: a %s answer names JINA_API_KEY as the way out and keeps the vendor message", async (_c, vendorErr) => {
    const s = await start();
    const r = await s.execute(STUB(`return nil, ${JSON.stringify(vendorErr)}`), { timeoutMs: 20000 });
    const err = (r as { returns?: string[] }).returns?.[1] ?? "";
    expect(err).toContain("web.search failed");
    expect(err).toContain(vendorErr);
    expect(err).toContain("JINA_API_KEY");
  }, 30_000);

  it("RF-WEBSEARCH-02: an unrelated failure (DNS, timeout) does not get the key advice", async () => {
    const s = await start();
    const r = await s.execute(STUB(`return nil, "curl: (6) Could not resolve host"`), { timeoutMs: 20000 });
    const err = (r as { returns?: string[] }).returns?.[1] ?? "";
    expect(err).toContain("Could not resolve host");
    expect(err).not.toContain("JINA_API_KEY");
  }, 30_000);
});
