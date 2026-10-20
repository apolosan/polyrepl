// RF-782: helpers v1 packs (state, fs, sh, text, json, time, path) — safe-fence load.
// This test verifies the helpers injection mechanism at the bridge level.
// The actual helpers source is loaded by the host (TypeScript) and shipped via
// buildTurnChunk; here we only verify the protocol works end-to-end.

import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { resolve } from "node:path";

const BRIDGE = resolve(import.meta.dirname, "..", "..", "src/js/bridge.mjs");
interface Resp { nonce: string; kind: "OK" | "ERR"; payload: string }
function parseResp(line: string): Resp | null {
  const m = /^<<JSREPL:([0-9a-f]+):(OK|ERR):([0-9a-f]*)>>$/.exec(line.trim());
  if (!m) return null;
  return { nonce: m[1]!, kind: m[2] as "OK" | "ERR", payload: m[3] ? Buffer.from(m[3], "hex").toString("utf8") : "" };
}
function encode(code: string, nonce: string): string {
  return `<<JSREPL:${nonce}:OK:${Buffer.from(code, "utf8").toString("hex")}>>\n`;
}
let proc: ChildProcessWithoutNullStreams;
const responses: Resp[] = [];
beforeAll(async () => {
  proc = spawn("node", [BRIDGE], { stdio: ["pipe", "pipe", "pipe"] });
  let lineBuf = "";
  proc.stdout.on("data", (chunk: Buffer) => {
    lineBuf += chunk.toString("utf8");
    for (;;) {
      const nl = lineBuf.indexOf("\n");
      if (nl < 0) break;
      const line = lineBuf.slice(0, nl);
      lineBuf = lineBuf.slice(nl + 1);
      if (!line.trim()) continue;
      const r = parseResp(line);
      if (r) responses.push(r);
    }
  });
  await new Promise<void>((r, j) => { const t = setTimeout(() => j(new Error("boot")), 5000); const i = setInterval(() => { if (responses.length > 0) { clearTimeout(t); clearInterval(i); r(); } }, 50); });
});
afterAll(() => { try { proc.kill(); } catch {} });
function send(code: string, nonce: string): Promise<Resp> {
  return new Promise((r, j) => { const t = setTimeout(() => j(new Error("timeout")), 5000); const i = setInterval(() => { const f = responses.find((x) => x.nonce === nonce); if (f) { clearTimeout(t); clearInterval(i); r(f); } }, 30); proc.stdin.write(encode(code, nonce)); });
}

describe("js-helpers injected (RF-782) — bridge-level smoke", () => {
  it("RF-782: bridge accepts a helpers-load chunk pattern (IIFE wrapper is parseable)", async () => {
    // Simulate the helpersLoadChunk pattern: an IIFE that defines globalThis.__h
    const r = await send("(function () { globalThis.__h = { ok: true }; })(); globalThis.__h.ok", "40000001");
    expect(r.kind).toBe("OK");
    expect(r.payload).toContain("true");
  });
});
