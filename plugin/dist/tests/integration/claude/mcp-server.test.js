// RF-CC-MCP-01..06 + RF-CC-CTL-01..03: the stdio MCP server speaks JSON-RPC 2.0 the way
// Claude Code does (measured client: protocol 2025-11-25, `_meta.progressToken`,
// `claudecode/toolUseId`), and the hook/command CLI reaches the SAME live host through the
// control socket keyed by the owning Claude Code process.
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMcpServer } from "../../../src/claude/mcp-server.js";
import { claudeProcessKey, controlSocketPath } from "../../../src/claude/control.js";
import { recallBuiltinUserPref, rememberLanguage } from "../../../src/tools/polyrepl.js";
import { rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { killAllJsReplForTests } from "../../../src/tools/jsrepl.js";
import { useReplScriptMode } from "../../helpers/repl-script-mode.js";
import { rmrf } from "../../helpers/tmpdir.js";
const REPO = path.resolve(__dirname, "../../..");
let root;
let runtime;
let env;
let stdin;
let lines;
let server;
let nextId = 1;
function rpc(method, params, timeoutMs = 60_000) {
    const id = nextId++;
    stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    const t0 = Date.now();
    return new Promise((resolve, reject) => {
        const poll = setInterval(() => {
            const hit = lines.find((l) => l.id === id);
            if (hit) {
                clearInterval(poll);
                resolve(hit);
            }
            else if (Date.now() - t0 > timeoutMs) {
                clearInterval(poll);
                reject(new Error(`timeout ${method}`));
            }
        }, 10);
    });
}
function cli(args, input) {
    return new Promise((resolve) => {
        const child = spawn("bun", [path.join(REPO, "src/claude/cli.ts"), ...args], { env, cwd: root });
        let out = "";
        child.stdout.on("data", (c) => (out += c));
        child.on("close", (code) => resolve({ code, out }));
        child.stdin.end(input);
    });
}
beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-cc-mcp-"));
    runtime = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-cc-run-"));
    useReplScriptMode(root);
    rememberLearningActive(false, root);
    rememberLanguage("js", root);
    env = {
        ...process.env,
        LUAREPL_RLM: "0",
        XDG_RUNTIME_DIR: runtime,
        CLAUDE_CODE_SESSION_ID: "mcp-sess",
        CLAUDE_CODE_MESSAGING_SOCKET: `/tmp/cc-socks/${900000 + (process.pid % 99999)}.sock`,
        CLAUDE_PROJECT_DIR: root,
    };
    stdin = new PassThrough();
    const stdout = new PassThrough();
    lines = [];
    let buf = "";
    stdout.on("data", (c) => {
        buf += c;
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
            lines.push(JSON.parse(buf.slice(0, nl)));
            buf = buf.slice(nl + 1);
        }
    });
    server = await runMcpServer({ input: stdin, output: stdout, env, projectRoot: root });
    await server.host;
}, 120_000);
afterAll(async () => {
    stdin.end();
    await server.done;
    killAllJsReplForTests();
    rmrf(root);
    rmrf(runtime);
});
describe("RF-CC-MCP: JSON-RPC surface", () => {
    it("RF-CC-MCP-01: initialize echoes the client protocol and carries pi's guidelines as instructions", async () => {
        const r = await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: { roots: {} }, clientInfo: { name: "claude-code" } });
        expect(r.result.protocolVersion).toBe("2025-11-25");
        expect(r.result.serverInfo.name).toBe("polyrepl");
        expect(r.result.serverInfo.version).toMatch(/^\d+\.\d+\.\d+/);
        expect(r.result.capabilities.tools).toBeDefined();
        expect(String(r.result.instructions)).toContain("polyrepl");
    });
    it("RF-CC-MCP-02: tools/list exposes polyrepl with a raised result cap aligned to the 50 KB envelope", async () => {
        const r = await rpc("tools/list", {});
        const poly = r.result.tools.find((t) => t.name === "polyrepl");
        expect(poly.inputSchema.properties.code.type).toBe("string");
        expect(poly._meta["anthropic/maxResultSizeChars"]).toBeGreaterThanOrEqual(50_000);
    });
    it("RF-CC-MCP-03: tools/call runs a real turn and returns the envelope as MCP text content", async () => {
        const r = await rpc("tools/call", { name: "polyrepl", arguments: { code: "console.log('mcp-'+(6*7))" }, _meta: { progressToken: 7, "claudecode/toolUseId": "toolu_x" } });
        const t = r.result.content.map((c) => c.text).join("");
        expect(t).toContain("mcp-42");
        expect(t).toMatch(/\[END\]/);
    });
    it("RF-CC-MCP-04: an unknown method is JSON-RPC -32601 and a notification gets no reply", async () => {
        const r = await rpc("resources/list", {});
        expect(r.error.code).toBe(-32601);
        const before = lines.length;
        stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
        await new Promise((res) => setTimeout(res, 100));
        expect(lines.length).toBe(before);
    });
    it("RF-CC-MCP-05: malformed JSON yields a -32700 parse error without killing the server", async () => {
        stdin.write("{not json\n");
        await new Promise((res) => setTimeout(res, 100));
        expect(lines.some((l) => l.error?.code === -32700)).toBe(true);
        const r = await rpc("ping", {});
        expect(r.result).toEqual({});
    });
});
describe("RF-CC-CTL: hooks and slash command reach the live host", () => {
    it("RF-CC-CTL-01: the control socket is keyed by the owning Claude Code process (messaging socket pid)", () => {
        const key = claudeProcessKey(env, 1);
        expect(key).toMatch(/^9\d{5}$/);
        expect(fs.existsSync(controlSocketPath(key, env))).toBe(true);
    });
    it("RF-CC-CTL-02: `polyrepl-cc hook PreToolUse` denies a builtin through the live host (real process)", async () => {
        await cli(["hook", "UserPromptSubmit"], JSON.stringify({ session_id: "mcp-sess", prompt: "x" }));
        const { code, out } = await cli(["hook", "PreToolUse"], JSON.stringify({ session_id: "mcp-sess", tool_name: "Read", tool_input: { file_path: "/etc/hosts" } }));
        expect(code).toBe(0);
        expect(JSON.parse(out).hookSpecificOutput.permissionDecision).toBe("deny");
    }, 60_000);
    it("RF-CC-CTL-03: `polyrepl-cc cmd builtin on` changes the shared state and the next turn allows builtins", async () => {
        const { out } = await cli(["cmd", "builtin", "on"], "");
        expect(out.length).toBeGreaterThan(0);
        expect(recallBuiltinUserPref(root)).toBe(true);
        await cli(["hook", "UserPromptSubmit"], JSON.stringify({ session_id: "mcp-sess", prompt: "y" }));
        const { out: allowed } = await cli(["hook", "PreToolUse"], JSON.stringify({ session_id: "mcp-sess", tool_name: "Read", tool_input: {} }));
        expect(allowed.trim()).toBe("");
    }, 60_000);
    it("RF-CC-WAKE-01: an idle agent is woken (exit 2 + message on stderr) when the extension calls sendMessage({triggerTurn})", async () => {
        const child = spawn("bun", [path.join(REPO, "src/claude/cli.ts"), "wake-wait"], { env, cwd: root });
        let err = "";
        child.stderr.on("data", (c) => (err += c));
        child.stdin.end("{}");
        await new Promise((r) => setTimeout(r, 1500));
        (await server.host).shim.api.sendMessage({ content: "job j-42 finished: ok" }, { triggerTurn: true });
        const code = await new Promise((r) => child.on("close", r));
        expect(code).toBe(2);
        expect(err).toContain("job j-42 finished: ok");
    }, 60_000);
    it("RF-CC-WAKE-02: a newer waiter supersedes an older one (no stacked wakes) and the message is delivered exactly once", async () => {
        const start = () => {
            const c = spawn("bun", [path.join(REPO, "src/claude/cli.ts"), "wake-wait"], { env, cwd: root });
            let err = "";
            c.stderr.on("data", (d) => (err += d));
            c.stdin.end("{}");
            return { done: new Promise((r) => c.on("close", r)), err: () => err };
        };
        const older = start();
        await new Promise((r) => setTimeout(r, 1500));
        const newer = start();
        expect(await older.done).toBe(0);
        await new Promise((r) => setTimeout(r, 500));
        (await server.host).shim.api.sendMessage({ content: "once-only" }, { triggerTurn: true });
        expect(await newer.done).toBe(2);
        expect(newer.err()).toContain("once-only");
        expect((await server.host).shim.takeQueued()).toEqual([]);
    }, 60_000);
    it("RF-CC-WAKE-03: a message without triggerTurn never wakes an idle agent (it waits for the next prompt)", async () => {
        const c = spawn("bun", [path.join(REPO, "src/claude/cli.ts"), "wake-wait"], { env: { ...env, POLYREPL_WAKE_TIMEOUT_MS: "3000" }, cwd: root });
        c.stdin.end("{}");
        await new Promise((r) => setTimeout(r, 1000));
        (await server.host).shim.api.sendMessage({ content: "quiet" }, { triggerTurn: false });
        expect(await new Promise((r) => c.on("close", r))).toBe(0);
        expect((await server.host).shim.takeQueued().map((q) => q.text)).toEqual(["quiet"]);
    }, 60_000);
    it("RF-CC-CTL-05: `cmd clm status` is the /polyrepl clm subdomain while `cmd-clm` is the separate /clm command (same split as pi)", async () => {
        const sub = await cli(["cmd", "clm", "status"], "");
        expect(sub.out).not.toMatch(/usage: compact/);
        expect(sub.out).toMatch(/CLM|clm/);
        const own = await cli(["cmd-clm", "annotations", "list"], "");
        expect(own.out.trim()).toBe("[]");
    }, 60_000);
    it("RF-CC-CTL-04: inside a sub-LLM child the hook CLI is silent and exits 0", async () => {
        const child = spawn("bun", [path.join(REPO, "src/claude/cli.ts"), "hook", "PreToolUse"], { env: { ...env, POLYREPL_SUBLLM: "1" } });
        let out = "";
        child.stdout.on("data", (c) => (out += c));
        child.stdin.end(JSON.stringify({ tool_name: "Read" }));
        const code = await new Promise((r) => child.on("close", r));
        expect(code).toBe(0);
        expect(out).toBe("");
    });
});
