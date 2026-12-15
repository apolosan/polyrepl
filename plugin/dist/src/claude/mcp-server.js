// polyrepl MCP server for Claude Code (stdio, newline-delimited JSON-RPC 2.0).
// Hosts the pi extension over the ExtensionAPI shim (host.ts) and serves the control
// socket that this Claude Code process's hooks and /polyrepl command talk to.
import * as readline from "node:readline";
import { createClaudeHost } from "./host.js";
import { claudeProcessKey, controlSocketPath, serveControl } from "./control.js";
import { getPolyreplVersion } from "../version.js";
/** Matches the extension's 50 KB envelope cap with headroom (Claude Code default is 25 k tokens). */
const MAX_RESULT_CHARS = 60_000;
export async function runMcpServer(opts = {}) {
    const env = opts.env ?? process.env;
    const input = opts.input ?? process.stdin;
    const output = opts.output ?? process.stdout;
    const projectRoot = opts.projectRoot ?? env.POLYREPL_PROJECT_ROOT ?? env.CLAUDE_PROJECT_DIR ?? process.cwd();
    const hostReady = createClaudeHost({ projectRoot, env });
    const send = (m) => void output.write(JSON.stringify(m) + "\n");
    const inflight = new Map();
    const control = opts.control !== false
        ? hostReady.then((host) => serveControl(controlSocketPath(claudeProcessKey(env, process.ppid), env), async (req) => req.op === "hook"
            ? host.handleHook(req.event, req.input)
            : req.op === "wake"
                ? host.shim.waitForWake(req.timeoutMs)
                : req.op === "panel"
                    ? host.panel(req.rowId, req.delta)
                    : host.runCommand(req.name, req.args)))
        : undefined;
    async function dispatch(m) {
        const reply = (result) => send({ jsonrpc: "2.0", id: m.id, result });
        const fail = (code, message) => send({ jsonrpc: "2.0", id: m.id, error: { code, message } });
        switch (m.method) {
            case "initialize": {
                const host = await hostReady;
                return reply({
                    protocolVersion: m.params?.protocolVersion ?? "2025-06-18",
                    capabilities: { tools: { listChanged: false } },
                    serverInfo: { name: "polyrepl", version: getPolyreplVersion() },
                    instructions: host.instructions(),
                });
            }
            case "ping":
                return reply({});
            case "tools/list": {
                const host = await hostReady;
                return reply({ tools: host.listTools().map((t) => ({ ...t, _meta: { "anthropic/maxResultSizeChars": MAX_RESULT_CHARS } })) });
            }
            case "tools/call": {
                const host = await hostReady;
                const ac = new AbortController();
                inflight.set(String(m.id), ac);
                const token = m.params?._meta?.progressToken;
                let step = 0;
                try {
                    const r = await host.callTool(String(m.params?.name ?? ""), m.params?.arguments ?? {}, {
                        signal: ac.signal,
                        toolCallId: m.params?._meta?.["claudecode/toolUseId"],
                        onUpdate: (text) => {
                            if (token !== undefined)
                                send({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: token, progress: ++step, message: text.slice(0, 200) } });
                        },
                    });
                    return reply(r);
                }
                finally {
                    inflight.delete(String(m.id));
                }
            }
            case "notifications/cancelled":
                inflight.get(String(m.params?.requestId))?.abort();
                return;
            default:
                if (m.id !== undefined && m.method)
                    return fail(-32601, `Method not found: ${m.method}`);
        }
    }
    const done = new Promise((resolve) => {
        const rl = readline.createInterface({ input });
        rl.on("line", (line) => {
            if (!line.trim())
                return;
            let m;
            try {
                m = JSON.parse(line);
            }
            catch {
                return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
            }
            dispatch(m).catch((err) => {
                if (m.id !== undefined)
                    send({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: err instanceof Error ? err.message : String(err) } });
            });
        });
        rl.on("close", async () => {
            for (const ac of inflight.values())
                ac.abort();
            try {
                await (await hostReady).shutdown();
            }
            catch {
                /* shutdown is best effort */
            }
            (await control)?.close();
            resolve();
        });
    });
    return { done, host: hostReady };
}
