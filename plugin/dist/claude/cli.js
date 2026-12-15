#!/usr/bin/env node
// polyrepl-cc — the Claude Code plugin's hook and slash-command entry.
//   polyrepl-cc hook <Event>   (hook JSON on stdin; hook JSON/text on stdout)
//   polyrepl-cc cmd <args...>       (/polyrepl:polyrepl)
//   polyrepl-cc cmd-clm <args...>   (/polyrepl:clm)
//   polyrepl-cc wake-wait   (async rewake hook: wakes the idle agent on a triggerTurn message)
// Both forward to this Claude Code process's MCP server so they act on the SAME live
// extension instance the tool runs in. A command falls back to an in-process host when
// the server is unreachable; a hook then does nothing (fail-open, never blocks the user).
import { claudeProcessKey, controlSocketPath, requestControl } from "./control.js";
const env = process.env;
function readStdin() {
    return new Promise((resolve) => {
        if (process.stdin.isTTY)
            return resolve("");
        let data = "";
        process.stdin.setEncoding("utf8");
        process.stdin.on("data", (c) => (data += c));
        process.stdin.on("end", () => resolve(data));
    });
}
async function forward(req, timeoutMs, attempts = 10) {
    const socket = controlSocketPath(claudeProcessKey(env, process.ppid), env);
    // The server may still be booting when the very first hook fires.
    for (let attempt = 0; attempt < attempts; attempt++) {
        const res = await requestControl(socket, req, timeoutMs);
        if (res)
            return res;
        await new Promise((r) => setTimeout(r, 300));
    }
    return null;
}
async function main(argv) {
    const [mode, ...rest] = argv;
    if (mode === "hook") {
        const event = rest[0] ?? "";
        const raw = await readStdin();
        if (env.POLYREPL_SUBLLM === "1")
            return 0;
        let input = {};
        try {
            input = raw.trim() ? JSON.parse(raw) : {};
        }
        catch {
            return 0;
        }
        // SessionEnd hooks share a 1.5 s budget: one quick attempt, never the boot retries.
        const res = event === "SessionEnd"
            ? await forward({ op: "hook", event, input }, 1_000, 1)
            : await forward({ op: "hook", event, input }, Number(env.POLYREPL_HOOK_TIMEOUT_MS ?? 55_000));
        const out = res?.ok ? res.result : {};
        if (out.json)
            process.stdout.write(JSON.stringify(out.json));
        else if (out.stdout)
            process.stdout.write(out.stdout);
        return 0;
    }
    if (mode === "wake-wait") {
        // asyncRewake hook: block until the extension asks to wake the idle agent (pi's
        // sendMessage({triggerTurn})); exit 2 + stderr wakes Claude Code with that message.
        await readStdin();
        if (env.POLYREPL_SUBLLM === "1")
            return 0;
        const timeoutMs = Number(env.POLYREPL_WAKE_TIMEOUT_MS ?? 30 * 60_000);
        const res = await forward({ op: "wake", timeoutMs }, timeoutMs + 5_000, 3);
        const text = res?.ok && typeof res.result === "string" ? res.result : "";
        if (!text)
            return 0;
        process.stderr.write(text);
        return 2;
    }
    if (mode === "cmd" || mode === "cmd-clm") {
        // `cmd` is pi's /polyrepl (including its own `clm` subdomain); `cmd-clm` is pi's separate /clm.
        const name = mode === "cmd-clm" ? "clm" : "polyrepl";
        const args = rest.join(" ").trim();
        const res = await forward({ op: "command", name, args }, 120_000);
        let text;
        if (res?.ok)
            text = String(res.result ?? "");
        else {
            const { createClaudeHost } = await import("./host.js");
            const host = await createClaudeHost({ projectRoot: env.CLAUDE_PROJECT_DIR ?? process.cwd(), env });
            text = await host.runCommand(name, args);
            await host.shutdown();
        }
        process.stdout.write(text.endsWith("\n") || text === "" ? text : text + "\n");
        return 0;
    }
    if (mode === "panel") {
        // RF-CC-PANEL: `panel [<rowId> <delta>]` prints the menu model as JSON (the mod draws it).
        const [rowId, delta] = rest;
        const req = rowId === undefined ? { op: "panel" } : { op: "panel", rowId, delta: Number(delta ?? 0) };
        const res = await forward(req, 30_000);
        let model;
        if (res?.ok)
            model = res.result;
        else if (res)
            throw new Error(res.error ?? "panel failed");
        else {
            const { createClaudeHost } = await import("./host.js");
            const host = await createClaudeHost({ projectRoot: env.CLAUDE_PROJECT_DIR ?? process.cwd(), env });
            try {
                model = await host.panel(req.op === "panel" ? req.rowId : undefined, req.op === "panel" ? req.delta : 0);
            }
            finally {
                await host.shutdown();
            }
        }
        process.stdout.write(JSON.stringify(model) + "\n");
        return 0;
    }
    process.stderr.write("usage: polyrepl-cc hook <Event> | cmd <args...> | cmd-clm <args...> | panel [<rowId> <delta>] | wake-wait\n");
    return 2;
}
main(process.argv.slice(2)).then((code) => process.exit(code), (err) => {
    process.stderr.write(`polyrepl-cc: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(env.POLYREPL_SUBLLM === "1" ? 0 : 1);
});
