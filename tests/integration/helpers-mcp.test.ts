import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LuaReplSession } from "../../src/repl/session.js";

// RF-39: mcp pack against a REAL stdio JSON-RPC fake server (node subprocess).
// No mocks of the layer under test: the bridge spawns the server for real.
// @slow: node subprocess spawn per bridge call (~100-300ms) — legitimate vendor integration case.

const FAKE_SERVER = `
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    if (m.method === "initialize") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2024-11-05", capabilities: {}, serverInfo: { name: "fake", version: "0.0.0" } } }) + "\\n");
    } else if (m.method === "tools/list") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "echo", description: "echoes arguments", inputSchema: { type: "object" } }] } }) + "\\n");
    } else if (m.method === "tools/call") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "echo:" + JSON.stringify(m.params.arguments) }] } }) + "\\n");
    }
  }
});
`;

let root: string;
let session: LuaReplSession | null = null;

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-hmcp-"));
  const serverPath = path.join(root, "fake-mcp.mjs");
  fs.writeFileSync(serverPath, FAKE_SERVER);
  fs.mkdirSync(path.join(root, ".pi"), { recursive: true });
  fs.writeFileSync(
    path.join(root, ".pi", "mcp.json"),
    JSON.stringify({
      mcpServers: {
        fake: { command: process.execPath, args: [serverPath] },
        remoteone: { type: "remote", url: "https://mcp.example.com/sse" },
      },
    }),
  );
  session = await LuaReplSession.start({ projectRoot: root });
});
afterEach(() => {
  session?.kill();
  session = null;
  fs.rmSync(root, { recursive: true, force: true });
});

const run = (code: string) => session!.execute(code, { timeoutMs: 20000 });

describe("mcp pack (RF-39)", () => {
  it("RF-39: mcp.servers() lists servers configured in the project .pi/mcp.json", async () => {
    const r = await run(
      'local servers, err = mcp.servers()\n' +
      'local names = {}\nfor _, s in ipairs(servers) do names[#names+1] = s.name end\n' +
      'local j = table.concat(names, ",")\n' +
      'return tostring(err == nil and j:find("fake") ~= nil and j:find("remoteone") ~= nil)',
    );
    expect(r.ok && r.returns).toEqual(["true"]);
  });

  it("RF-39: mcp.tools(server) performs the JSON-RPC handshake and lists tools", async () => {
    const r = await run(
      'local tools, err = mcp.tools("fake")\n' +
      'return tostring(err == nil and type(tools) == "table"),\n' +
      '       tostring(tools and tools[1] and tools[1].name)',
    );
    expect(r.ok && r.returns).toEqual(["true", "echo"]);
  });

  it("RF-39: mcp.call(server, tool, args) roundtrips arguments through the real stdio protocol", async () => {
    const r = await run(
      'local res, err = mcp.call("fake", "echo", { a = 1 })\n' +
      'return tostring(err == nil and res ~= nil),\n' +
      '       tostring(res ~= nil and res.content ~= nil and res.content[1].text)',
    );
    expect(r.ok && r.returns).toEqual(["true", 'echo:{"a":1}']);
  });

  it("RF-39: unknown server returns err naming the known servers", async () => {
    const r = await run(
      'local v, err = mcp.call("ghost", "echo", {})\n' +
      'return tostring(v == nil), tostring(err ~= nil and err:find("fake") ~= nil)',
    );
    expect(r.ok && r.returns).toEqual(["true", "true"]);
  });

  it("RF-39: remote-type servers return a clear unsupported err (stdio only in v1)", async () => {
    const r = await run(
      'local v, err = mcp.tools("remoteone")\n' +
      'return tostring(v == nil), tostring(err ~= nil and err:find("remote") ~= nil)',
    );
    expect(r.ok && r.returns).toEqual(["true", "true"]);
  });
});
