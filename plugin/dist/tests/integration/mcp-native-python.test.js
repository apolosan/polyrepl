// tests/integration/mcp-native-python.test.ts
//
// RF-NMCP-005/017: the Python native MCP surface. The kernel blocks on the ZMQ
// reply socket exposed by bridge.py (PYREPL_REPLY_PORT) while the host answers
// over the existing CMD-resume channel (RF-88) — the dormant half of that path
// is completed here.
//
// @slow: real ipykernel boot (uv-managed interpreter) + real fake MCP server.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PythonBackend } from "../../src/repl/backend-python.js";
import { ReplSession } from "../../src/repl/session.js";
import { createMcpHostCallHandler, isMcpHostKind } from "../../src/mcp/host-calls.js";
import { getMcpManager, resetMcpManagersForTests } from "../../src/mcp/runtime.js";
const STDIO_SERVER = `
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\\n");
    if (m.method === "initialize") reply({ protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "fake", version: "0.0.1" } });
    else if (m.method === "tools/list") reply({ tools: [{ name: "echo", description: "e", inputSchema: { type: "object" } }] });
    else if (m.method === "tools/call") reply({ content: [{ type: "text", text: "echo:" + JSON.stringify(m.params.arguments) }] });
  }
});
`;
let root = "";
let homeBackup;
let session = null;
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-native-py-"));
    homeBackup = process.env.HOME;
    process.env.HOME = root;
    const server = path.join(root, "fake-server.mjs");
    fs.writeFileSync(server, STDIO_SERVER);
    fs.mkdirSync(path.join(root, ".pi"), { recursive: true });
    fs.writeFileSync(path.join(root, ".pi", "mcp.json"), JSON.stringify({ mcpServers: { fake: { command: process.execPath, args: [server] } } }));
    resetMcpManagersForTests();
});
afterEach(() => {
    if (session) {
        session.kill();
        session = null;
    }
    if (homeBackup !== undefined)
        process.env.HOME = homeBackup;
    resetMcpManagersForTests();
    fs.rmSync(root, { recursive: true, force: true });
});
describe("RF-NMCP-005: Python native surface (kernel REQ + CMD resume)", () => {
    it("RF-NMCP-005: mcp.servers/tools/call work from the kernel", async () => {
        session = new ReplSession(root, new PythonBackend());
        await session.start();
        const handler = createMcpHostCallHandler(getMcpManager(root));
        const code = [
            "import builtins",
            "n = builtins._polyrepl_native_mcp",
            'servers = n.servers()',
            'tools = n.tools("fake")',
            'res = n.call("fake", "echo", {"a": 1})',
            'print("servers=%d tools=%d echo=%s" % (len(servers["servers"]), len(tools["tools"]), res["text"]))',
            // Native-only (ADR-0024): the `mcp` global IS the native object; no helper pack exists.
            'print("pack=%s native_servers=%d native_tools=%d" % (str(type(mcp)).split(".")[-1].rstrip(">"), len(mcp.servers()["servers"]), len(mcp.tools("fake")["tools"])))',
        ].join("\n");
        const result = await session.execWithHostCalls(code, async (req) => (isMcpHostKind(req.kind) ? handler(req) : "unexpected:" + req.kind), { timeoutMs: 120_000 });
        expect(result.ok).toBe(true);
        expect(result.output).toContain('servers=1 tools=1 echo=echo:{"a":1}');
        expect(result.output).toContain("native_servers=1 native_tools=1");
    }, 180_000);
    it("RF-NMCP-005: an unknown server returns a structured error dict", async () => {
        session = new ReplSession(root, new PythonBackend());
        await session.start();
        const handler = createMcpHostCallHandler(getMcpManager(root));
        const code = [
            "import builtins",
            'print("err=" + str(builtins._polyrepl_native_mcp.call("ghost", "echo", {})["error"]))',
        ].join("\n");
        const result = await session.execWithHostCalls(code, async (req) => (isMcpHostKind(req.kind) ? handler(req) : "unexpected:" + req.kind), { timeoutMs: 120_000 });
        expect(result.ok).toBe(true);
        expect(result.output).toContain("unknown MCP server");
    }, 180_000);
});
