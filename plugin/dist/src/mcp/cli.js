// src/mcp/cli.ts
//
// RF-NMCP-017: one-shot CLI used by backends that cannot continue a running
// script (shell, Julia, Lisp). It speaks the SAME payload protocol as the
// host-call channel, so the JSON shapes are identical across backends:
//
//   node dist/mcp/cli.js servers
//   node dist/mcp/cli.js tools <server>
//   node dist/mcp/cli.js call <server> <tool> '<json args>'
//
// The process connects lazily, prints exactly one JSON document and exits.
import { McpManager } from "./manager.js";
/**
 * RF-NMCP-006/019: errors are STRUCTURED PAYLOAD, never a hard failure — the
 * same contract as the host-call channel. A non-zero exit would abort a shell
 * script mid-way (`set -e`-style), so callers inspect `"ok":false` instead.
 */
function fail(errorClass, message) {
    process.stdout.write(JSON.stringify({ ok: false, error: message, error_class: errorClass }) + "\n");
    process.exit(0);
}
async function main(argv) {
    const [op, server, tool, argsJson] = argv;
    if (op === undefined || op === "--help" || op === "-h") {
        process.stdout.write("usage: polyrepl-mcp servers | tools <server> | call <server> <tool> [json-args]\n");
        process.exit(op === undefined ? 2 : 0);
    }
    // RF-NMCP-013: the kill switch must reach the out-of-process shims too. Fail
    // fast with the SAME structured payload as any other CLI error (exit 0) so a
    // shell/Julia/Lisp script never aborts mid-way (RF-NMCP-019d).
    if (process.env.POLYREPL_MCP === "0") {
        fail("disabled", "native MCP is disabled (POLYREPL_MCP=0)");
    }
    const manager = new McpManager({ projectRoot: process.cwd(), autoSweep: false });
    try {
        if (op === "servers") {
            process.stdout.write(JSON.stringify({ ok: true, servers: manager.listServers() }) + "\n");
            return;
        }
        if (server === undefined)
            fail("malformed", `missing <server> argument for "${op}"`);
        if (op === "tools") {
            try {
                const tools = await manager.tools(server);
                process.stdout.write(JSON.stringify({ ok: true, tools }) + "\n");
            }
            catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                const errorClass = err.error_class ?? "rpc";
                fail(errorClass, message);
            }
            return;
        }
        if (op === "call") {
            if (tool === undefined)
                fail("malformed", "missing <tool> argument for call");
            let args = {};
            if (argsJson !== undefined && argsJson.trim() !== "") {
                try {
                    const parsed = JSON.parse(argsJson);
                    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                        fail("malformed", "args must be a JSON object");
                    }
                    args = parsed;
                }
                catch {
                    fail("malformed", "args is not valid JSON");
                }
            }
            const result = await manager.call(server, tool, args);
            process.stdout.write(JSON.stringify(result) + "\n");
            return;
        }
        fail("malformed", `unknown operation "${op}"`);
    }
    finally {
        await manager.shutdown().catch(() => { });
    }
}
main(process.argv.slice(2))
    .then(() => process.exit(0))
    .catch((err) => {
    process.stdout.write(JSON.stringify({ ok: false, error: String(err), error_class: "rpc" }) + "\n");
    process.exit(0);
});
