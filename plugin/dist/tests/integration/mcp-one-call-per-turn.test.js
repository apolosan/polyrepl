// tests/integration/mcp-one-call-per-turn.test.ts
//
// RF-NMCP-020: ONE MCP tool execution per polyrepl invocation — end to end.
// Real backends, real fake MCP server (stdio) and the real consolidated tool.
// Lua covers the in-process host-call channel (shared by Python/JS); shell
// covers the out-of-process CLI shim, where the budget must cross a process
// boundary. No mocks of the layer under test.
//
// @slow: real interpreter sessions + a spawned MCP server per test.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { polyreplTool, rememberLanguage, resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { useReplScriptMode } from "../helpers/repl-script-mode.js";
import { resetSessionsForTests } from "../../src/tools/luarepl.js";
import { resetShellSessionsForTests } from "../../src/tools/shellrepl.js";
import { killAllJsReplForTests } from "../../src/tools/jsrepl.js";
import { resetJuliaSessionsForTests } from "../../src/repl/julia-session.js";
import { resetSbclSessionsForTests } from "../../src/repl/sbcl-session.js";
import { buildSubLlmToolHooks, getMcpManager, rearmMcpSection, resetMcpManagersForTests, shutdownMcpManagers, } from "../../src/mcp/runtime.js";
import { resetMcpSectionForTests } from "../../src/mcp/catalog.js";
import { beginMcpTurn, endMcpTurn, resetMcpTurnForTests } from "../../src/mcp/turn-budget.js";
import { resetHelpersGateForTests } from "../../src/repl/helpers-gate.js";
const FAKE_SERVER = `
import * as fs from "node:fs";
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
    else if (m.method === "tools/list") reply({ tools: [{ name: "echo", description: "echoes", inputSchema: { type: "object" } }] });
    else if (m.method === "tools/call") {
      fs.appendFileSync(process.env.COUNT_FILE, m.params.name + "\\n");
      reply({ content: [{ type: "text", text: "echo:" + JSON.stringify(m.params.arguments) }] });
    }
  }
});
`;
let root = "";
let countFile = "";
let homeBackup;
let depotBackup;
let uvOfflineBackup;
function envelopeOf(result) {
    return result.content.find((c) => c.type === "text")?.text ?? "";
}
function executions() {
    if (!fs.existsSync(countFile))
        return 0;
    return fs.readFileSync(countFile, "utf8").split("\n").filter((l) => l.trim().length > 0).length;
}
async function run(language, code) {
    rememberLanguage(language, root);
    const result = await polyreplTool.execute("mcp-turn", { code, timeout_ms: 60_000 }, undefined, undefined, { cwd: root });
    return { text: envelopeOf(result), ok: result.details?.ok };
}
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-1call-"));
    // TOOL-CALL MODE IS THE DEFAULT: this test exercises the REPL script path.
    useReplScriptMode(root);
    homeBackup = process.env.HOME;
    depotBackup = process.env.JULIA_DEPOT_PATH;
    process.env.HOME = root; // isolate user-level MCP configs
    // HOME rotation must not hide Julia's package depot (precompiled stdlib).
    if (homeBackup)
        process.env.JULIA_DEPOT_PATH = depotBackup ?? path.join(homeBackup, ".julia");
    // Restriction 15 (c), infrastructure-only: a cold per-test uv cache makes uv
    // resolve pythons and wheels over the network (30-60 s), blowing the 30 s cap
    // and racing the teardown rmdir (ENOTEMPTY). Hermetic uv fails fast instead;
    // no assertion changes behaviour.
    uvOfflineBackup = process.env.UV_OFFLINE;
    process.env.UV_OFFLINE = "1";
    process.env.UV_NO_CACHE = "1";
    const server = path.join(root, "fake-server.mjs");
    fs.writeFileSync(server, FAKE_SERVER);
    countFile = path.join(root, "executions.log");
    fs.mkdirSync(path.join(root, ".pi"), { recursive: true });
    fs.writeFileSync(path.join(root, ".pi", "mcp.json"), JSON.stringify({
        mcpServers: {
            fake: {
                command: process.execPath,
                args: [server],
                env: { COUNT_FILE: countFile },
                directTools: true,
            },
        },
    }));
    resetMcpManagersForTests();
    resetMcpTurnForTests();
    resetMcpSectionForTests();
    rearmMcpSection();
    resetHelpersGateForTests();
    resetSessionsForTests();
    resetShellSessionsForTests();
    killAllJsReplForTests();
    resetJuliaSessionsForTests();
    resetSbclSessionsForTests();
    resetLiveLanguageForTests();
});
afterEach(async () => {
    resetSessionsForTests();
    resetShellSessionsForTests();
    killAllJsReplForTests();
    resetJuliaSessionsForTests();
    resetSbclSessionsForTests();
    // Close the fake MCP servers (transports) instead of only dropping the map:
    // a 20-minute suite must not accumulate child processes and open pipes.
    await shutdownMcpManagers();
    resetMcpManagersForTests();
    resetMcpTurnForTests();
    resetLiveLanguageForTests();
    if (homeBackup !== undefined)
        process.env.HOME = homeBackup;
    if (uvOfflineBackup === undefined)
        delete process.env.UV_OFFLINE;
    else
        process.env.UV_OFFLINE = uvOfflineBackup;
    delete process.env.UV_NO_CACHE;
    if (depotBackup !== undefined)
        process.env.JULIA_DEPOT_PATH = depotBackup;
    else
        delete process.env.JULIA_DEPOT_PATH;
    fs.rmSync(root, { recursive: true, force: true });
});
describe("RF-NMCP-020n: Lua — in-process host-call channel", () => {
    it("RF-NMCP-020n: the second mcp.call in one polyrepl execution is refused and the script continues", async () => {
        const { text } = await run("lua", [
            'local a, ae = mcp.call("fake", "echo", { n = 1 })',
            'print("first=" .. tostring(a and a.text))',
            'local b, be = mcp.call("fake", "echo", { n = 2 })',
            'print("second=" .. tostring(be))',
            'print("after-second")',
        ].join("\n"));
        expect(text).toContain("first=echo:");
        expect(text).toContain('"n":1');
        expect(text).toContain("second=");
        expect(text).toContain("MCP call budget exhausted");
        expect(text).toContain("after-second"); // a refusal never aborts the script
        expect(executions()).toBe(1); // the server saw exactly ONE execution
    });
    it("RF-NMCP-020n: the next polyrepl execution opens a fresh single slot", async () => {
        await run("lua", 'local a = mcp.call("fake", "echo", { n = 1 }); print(tostring(a and a.text))');
        expect(executions()).toBe(1);
        const second = await run("lua", 'local b = mcp.call("fake", "echo", { n = 2 }); print(tostring(b and b.text))');
        expect(second.text).toContain("echo:");
        expect(second.text).toContain('"n":2');
        expect(second.text).not.toContain("MCP call budget exhausted");
        expect(executions()).toBe(2);
    });
    it("RF-NMCP-020o: servers/tools discovery never consumes the single slot", async () => {
        const { text } = await run("lua", [
            'local s = mcp.servers()',
            'local t = mcp.tools("fake")',
            'print("servers=" .. tostring(#s) .. " tools=" .. tostring(#t))',
            'local a = mcp.call("fake", "echo", { k = 1 })',
            'print("call=" .. tostring(a and a.text))',
        ].join("\n"));
        expect(text).toContain("servers=1 tools=1");
        expect(text).toContain("call=echo:");
        expect(text).not.toContain("MCP call budget exhausted");
        expect(executions()).toBe(1);
    });
    it("RF-NMCP-020p: a failed first attempt still burns the slot (no retry in the same turn)", async () => {
        const { text } = await run("lua", [
            'local a, e1 = mcp.call("ghost", "echo", {})',
            'print("ghost=" .. tostring(e1))',
            'local b, e2 = mcp.call("fake", "echo", {})',
            'print("retry=" .. tostring(e2))',
        ].join("\n"));
        expect(text).toContain("ghost=");
        expect(text).toMatch(/unknown MCP server/i);
        expect(text).toContain("retry=");
        expect(text).toContain("MCP call budget exhausted");
        expect(executions()).toBe(0);
    });
    it("RF-NMCP-020s: a turn that dies after the first call still releases the budget", async () => {
        // Lua's os.exit kills the interpreter mid-turn: the wrapper must end the
        // turn in a finally block, so the NEXT polyrepl call is not starved.
        try {
            await run("lua", 'local a = mcp.call("fake", "echo", { n = 1 }); print("before-exit"); os.exit(1)');
        }
        catch {
            // the turn fails by design (interpreter exited) — cleanup must still run
        }
        expect(executions()).toBe(1);
        const next = await run("lua", 'local b = mcp.call("fake", "echo", { n = 2 }); print(tostring(b and b.text))');
        expect(next.text).toContain("echo:");
        expect(next.text).not.toContain("MCP call budget exhausted");
        expect(executions()).toBe(2);
    }, 120_000);
});
describe("RF-NMCP-020q: shell — out-of-process CLI shim", () => {
    it("RF-NMCP-020q: the second mcp_call in one polyrepl execution is refused across the process boundary", async () => {
        const { text } = await run("shell", [
            "mcp_call fake echo '{\"n\":1}'",
            "echo AFTER-FIRST",
            "mcp_call fake echo '{\"n\":2}'",
        ].join("\n"));
        expect(text).toContain("echo:");
        expect(text).toContain("AFTER-FIRST");
        expect(text).toContain("turn_budget_exhausted");
        expect(executions()).toBe(1);
    });
    it("RF-NMCP-020q: the next polyrepl execution gets a fresh slot in the shell backend too", async () => {
        await run("shell", "mcp_call fake echo '{\"n\":1}'");
        expect(executions()).toBe(1);
        const second = await run("shell", "mcp_call fake echo '{\"n\":2}'");
        expect(second.text).toContain("echo:");
        expect(second.text).not.toContain("turn_budget_exhausted");
        expect(executions()).toBe(2);
    });
    it("RF-NMCP-020o: mcp_servers/mcp_tools are free in the shell backend", async () => {
        const { text } = await run("shell", [
            "mcp_servers >/dev/null",
            "mcp_tools fake >/dev/null",
            "mcp_call fake echo '{\"n\":1}'",
        ].join("\n"));
        expect(text).toContain("echo:");
        expect(text).not.toContain("turn_budget_exhausted");
        expect(executions()).toBe(1);
    });
    it("RF-NMCP-020t: no budget marker outlives the turn", async () => {
        await run("shell", "mcp_call fake echo '{\"n\":1}'");
        const dir = path.join(root, ".agent", "mcp", "turns");
        const leftovers = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".used")) : [];
        expect(leftovers).toEqual([]);
    });
});
describe("RF-NMCP-020u: Julia — out-of-process CLI shim", () => {
    it("RF-NMCP-020u: the second mcp_call in one polyrepl execution is refused (Julia env bridge)", async () => {
        const { text } = await run("julia", [
            'a = mcp_call("fake", "echo", "{}")',
            'b = mcp_call("fake", "echo", "{}")',
            'after = "after-second"',
            '"first=" * a * "|second=" * b * "|" * after',
        ].join("\n"));
        expect(text).toContain("first=");
        expect(text).toContain("turn_budget_exhausted");
        expect(text).toContain("after-second");
        expect(executions()).toBe(1);
    }, 180_000);
    it("RF-NMCP-020u: the next polyrepl execution restores the Julia slot", async () => {
        await run("julia", 'println(mcp_call("fake", "echo", "{}"))');
        expect(executions()).toBe(1);
        const second = await run("julia", 'println(mcp_call("fake", "echo", "{}"))');
        expect(second.text).not.toContain("turn_budget_exhausted");
        expect(executions()).toBe(2);
    }, 180_000);
});
describe("RF-NMCP-020v: Common Lisp — out-of-process CLI shim", () => {
    it("RF-NMCP-020v: the second mcp-call in one polyrepl execution is refused (Lisp env bridge)", async () => {
        const { text } = await run("lisp", [
            '(format t "first=~A~%" (mcp-call "fake" "echo" "{}"))',
            '(format t "second=~A~%" (mcp-call "fake" "echo" "{}"))',
            '(format t "after-second~%")',
        ].join("\n"));
        expect(text).toContain("first=");
        expect(text).toContain("turn_budget_exhausted");
        expect(text).toContain("after-second");
        expect(executions()).toBe(1);
    }, 180_000);
    it("RF-NMCP-020v: the next polyrepl execution restores the Lisp slot", async () => {
        await run("lisp", '(format t "~A~%" (mcp-call "fake" "echo" "{}"))');
        expect(executions()).toBe(1);
        const second = await run("lisp", '(format t "~A~%" (mcp-call "fake" "echo" "{}"))');
        expect(second.text).not.toContain("turn_budget_exhausted");
        expect(executions()).toBe(2);
    }, 180_000);
});
describe("RF-NMCP-020j: sub-LLM shares the REPL slot", () => {
    it("RF-NMCP-020j: a sub-LLM mcp_call is refused once the REPL consumed the single slot", async () => {
        const turn = beginMcpTurn({ projectRoot: root });
        try {
            const replCall = await getMcpManager(root).call("fake", "echo", { n: 1 });
            expect(replCall.ok).toBe(true);
            const hooks = buildSubLlmToolHooks(root);
            expect(hooks).toBeDefined();
            const out = await hooks.execute("mcp_call", { server: "fake", tool: "echo", args: { n: 2 } });
            expect(out).toContain("turn_budget_exhausted");
            expect(out).toMatch(/next polyrepl execution/i);
            expect(executions()).toBe(1);
        }
        finally {
            endMcpTurn(turn);
        }
    });
    it("RF-NMCP-020j: the sub-LLM consumes the slot, then the REPL call is refused", async () => {
        const turn = beginMcpTurn({ projectRoot: root });
        try {
            const hooks = buildSubLlmToolHooks(root);
            const first = await hooks.execute("mcp_call", { server: "fake", tool: "echo", args: { n: 1 } });
            expect(first).not.toContain("turn_budget_exhausted");
            const replCall = await getMcpManager(root).call("fake", "echo", { n: 2 });
            expect(replCall.ok).toBe(false);
            expect(replCall.error_class).toBe("turn_budget_exhausted");
            expect(executions()).toBe(1);
        }
        finally {
            endMcpTurn(turn);
        }
    });
});
describe("RF-NMCP-013: kill switch reaches the out-of-process shell shim", () => {
    it("RF-NMCP-013: POLYREPL_MCP=0 makes mcp_call/mcp_servers fail fast (no execution)", async () => {
        process.env.POLYREPL_MCP = "0";
        try {
            const { text } = await run("shell", "mcp_call fake echo '{}'\nmcp_servers");
            expect(text).toContain("POLYREPL_MCP=0");
            expect(text).toContain("disabled");
            expect(executions()).toBe(0);
        }
        finally {
            delete process.env.POLYREPL_MCP;
        }
    });
    it("RF-NMCP-013: the kill switch suppresses the one-shot [MCP] section", async () => {
        process.env.POLYREPL_MCP = "0";
        try {
            const { text } = await run("shell", "echo ALIVE");
            expect(text).toContain("ALIVE");
            expect(text).not.toContain("mcp.call(server, tool, args)");
        }
        finally {
            delete process.env.POLYREPL_MCP;
        }
    });
});
describe("RF-NMCP-020w: JavaScript — in-process bridge host-call", () => {
    it("RF-NMCP-020w: the second await mcp.call in one polyrepl execution is refused", async () => {
        const { text } = await run("js", [
            'const a = await mcp.call("fake", "echo", { n: 1 });',
            'const b = await mcp.call("fake", "echo", { n: 2 });',
            '"first=" + a.text + "|second=" + b.error + "|after"',
        ].join("\n"));
        expect(text).toContain("first=");
        expect(text).toContain("MCP call budget exhausted");
        expect(text).toContain("|after");
        expect(executions()).toBe(1);
    });
    it("RF-NMCP-020w: the next polyrepl execution restores the JS slot", async () => {
        await run("js", 'await mcp.call("fake", "echo", {}); "ok"');
        expect(executions()).toBe(1);
        const second = await run("js", 'await mcp.call("fake", "echo", {}); "ok"');
        expect(second.text).not.toContain("MCP call budget exhausted");
        expect(executions()).toBe(2);
    });
});
