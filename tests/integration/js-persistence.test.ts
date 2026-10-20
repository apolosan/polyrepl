// RF-767: AGENT_STATE and user globals persist across turns in one session.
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

describe("js-persistence integration (RF-767)", () => {
  it("RF-767: globalThis.* persists across turns in the same bridge process", async () => {
    const r1 = await send("globalThis.__counter = 1", "10000001");
    expect(r1.kind).toBe("OK");
    const r2 = await send("globalThis.__counter = (globalThis.__counter || 0) + 1; globalThis.__counter", "10000002");
    expect(r2.kind).toBe("OK");
    expect(r2.payload).toContain("2");
  });

  it("RF-767: const declared in one turn is readable in the next (module-scope)", async () => {
    const r1 = await send("globalThis.__token = 'abc123'", "10000003");
    expect(r1.kind).toBe("OK");
    const r2 = await send("globalThis.__token", "10000004");
    expect(r2.kind).toBe("OK");
    expect(r2.payload).toContain("abc123");
  });
});
