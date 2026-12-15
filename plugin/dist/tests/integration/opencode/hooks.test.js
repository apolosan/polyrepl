// RF-OC-04..11 (P2): the OpenCode host maps its native hooks onto pi's events — prompt admission
// -> before_agent_start, model context -> system injection + tool hiding, permission evaluation ->
// family gate, session events -> lifecycle, idle -> turn_end + triggerTurn delivery. Only the
// OpenCode plugin context is faked; extension, shim and interpreters are real.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createOpenCodeHost } from "../../../src/opencode/plugin.js";
import { recallBuiltinUserPref, rememberLanguage } from "../../../src/tools/polyrepl.js";
import { rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { recallToolActive } from "../../../src/repl/tool-active-state.js";
import { killAllJsReplForTests } from "../../../src/tools/jsrepl.js";
import { resetShellSessionsForTests } from "../../../src/tools/shellrepl.js";
import { useReplScriptMode } from "../../helpers/repl-script-mode.js";
import { rmrf } from "../../helpers/tmpdir.js";
function fakeOpenCode(directory) {
    const tools = new Map();
    const commands = new Map();
    const hooks = new Map();
    const synthetic = [];
    const queue = [];
    let wake = null;
    const reg = (domain) => async (name, cb) => {
        const k = `${domain}.${name}`;
        hooks.set(k, [...(hooks.get(k) ?? []), cb]);
        return { dispose: async () => undefined };
    };
    const ctx = {
        location: { directory },
        tool: { transform: async (cb) => { cb({ add: (t) => tools.set(t.name, t) }); return {}; }, hook: reg("tool") },
        command: { transform: async (cb) => { cb({ add: (c) => commands.set(c.name, c) }); return {}; } },
        session: { synthetic: async (i) => { synthetic.push(i); return {}; }, hook: reg("session") },
        permission: { hook: reg("permission") },
        event: {
            subscribe: (o) => ({
                async *[Symbol.asyncIterator]() {
                    while (!o.signal?.aborted) {
                        if (queue.length) {
                            yield queue.shift();
                            continue;
                        }
                        await new Promise((r) => { wake = r; o.signal?.addEventListener("abort", () => r(), { once: true }); });
                    }
                },
            }),
        },
    };
    const fire = async (k, e) => { for (const h of hooks.get(k) ?? [])
        await h(e); return e; };
    const emitEvent = async (ev) => { queue.push(ev); wake?.(); await new Promise((r) => setTimeout(r, 30)); };
    const prompt = (sessionID = "ses_a", text = "do something") => fire("session.prompt", { sessionID, messageID: "msg_1", prompt: { text }, delivery: "steer" });
    const context = (sessionID = "ses_a", names = ["read", "shell", "edit", "polyrepl", "subagent", "question"]) => fire("session.context", { sessionID, agent: "build", system: [], messages: [], options: {}, tools: Object.fromEntries(names.map((n) => [n, { description: n, input: {} }])) });
    const evaluate = (action, sessionID = "ses_a") => fire("permission.evaluate", { sessionID, action, resources: ["x"], effect: "allow", message: undefined });
    const call = (input, sessionID = "ses_a") => tools.get("polyrepl").execute(input, { sessionID, id: `call_${Date.now()}`, signal: new AbortController().signal });
    const command = (text, sessionID = "ses_a") => commands.get("polyrepl").execute({ sessionID, prompt: { text }, delivery: "steer" });
    return { ctx, hooks, synthetic, fire, emitEvent, prompt, context, evaluate, call, command };
}
const roots = [];
let root = "";
let oc;
let host;
const cleanups = [];
const prevRlm = process.env.LUAREPL_RLM;
const text = (r) => String(r.content ?? "");
beforeAll(() => { process.env.LUAREPL_RLM = "0"; });
beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-oc-hooks-"));
    roots.push(root);
    useReplScriptMode(root);
    rememberLearningActive(false, root);
    rememberLanguage("js", root);
    oc = fakeOpenCode(root);
    host = await createOpenCodeHost(oc.ctx);
    cleanups.push(host.cleanup);
});
afterAll(async () => {
    for (const c of cleanups)
        await c();
    killAllJsReplForTests();
    resetShellSessionsForTests();
    for (const r of roots)
        rmrf(r);
    if (prevRlm === undefined)
        delete process.env.LUAREPL_RLM;
    else
        process.env.LUAREPL_RLM = prevRlm;
});
describe("RF-OC-04: builtin exclusivity — hidden from the model and denied at permission time", () => {
    it("RF-OC-04: after prompt admission (RF-12 baseline) OpenCode built-ins are removed from the model's tools; polyrepl and host infrastructure stay", async () => {
        await oc.prompt();
        const e = await oc.context();
        expect(Object.keys(e.tools).sort()).toEqual(["polyrepl", "question", "subagent"]);
    });
    it.each(["read", "shell", "edit", "glob", "grep", "webfetch"])("RF-OC-04b: a `%s` permission evaluation is denied with a reason pointing to polyrepl", async (action) => {
        await oc.prompt();
        const e = await oc.evaluate(action);
        expect(e.effect).toBe("deny");
        expect(e.message).toMatch(/polyrepl/);
    });
    it("RF-OC-04c: permission actions outside the pi families are never touched", async () => {
        await oc.prompt();
        for (const action of ["external_directory", "doom_loop", "subagent"])
            expect((await oc.evaluate(action)).effect, action).toBe("allow");
    });
    it("RF-OC-04d: `/polyrepl builtin on` (the pref pi reads) lets built-ins through on the next prompt — visible and allowed", async () => {
        await oc.command("builtin on");
        expect(recallBuiltinUserPref(root)).toBe(true);
        await oc.prompt();
        expect(Object.keys((await oc.context()).tools)).toEqual(expect.arrayContaining(["read", "shell", "polyrepl"]));
        expect((await oc.evaluate("read")).effect).toBe("allow");
    });
    it("RF-OC-04e: POLYREPL_ENFORCE_EXCLUSIVE=0 disables the built-in gate", async () => {
        process.env.POLYREPL_ENFORCE_EXCLUSIVE = "0";
        try {
            await oc.prompt();
            expect((await oc.evaluate("read")).effect).toBe("allow");
            expect(Object.keys((await oc.context()).tools)).toContain("read");
        }
        finally {
            delete process.env.POLYREPL_ENFORCE_EXCLUSIVE;
        }
    });
});
describe("RF-OC-05: `/polyrepl off` and lockout prevention (RF-189)", () => {
    it("RF-OC-05: `/polyrepl off` hides and blocks the polyrepl tool and never leaves the model with zero tools", async () => {
        await oc.command("off");
        expect(recallToolActive(root)).toBe(false);
        await oc.prompt();
        const tools = Object.keys((await oc.context()).tools);
        expect(tools).not.toContain("polyrepl");
        expect(tools).toEqual(expect.arrayContaining(["read", "shell"]));
        const r = await oc.call({ code: "console.log('must-not-run')" });
        expect(r.metadata?.isError).toBe(true);
        expect(text(r)).not.toContain("must-not-run");
        expect(text(r)).toMatch(/OFF|off/);
    });
    it("RF-OC-05b: `/polyrepl on` restores the tool on the next prompt", async () => {
        await oc.command("off");
        await oc.command("on");
        await oc.prompt();
        expect(Object.keys((await oc.context()).tools)).toContain("polyrepl");
        expect(text(await oc.call({ code: "console.log('back-on')" }))).toContain("back-on");
    });
});
describe("RF-OC-06: before_agent_start output reaches the model as system text of that session only", () => {
    it("RF-OC-06: a handler's systemPrompt is pushed into every model call of the admitting session, not into another session", async () => {
        host.shim.api.on("before_agent_start", (ev) => (ev.sessionId === "ses_s" ? { systemPrompt: "OC-STEER-PROBE" } : undefined));
        await oc.prompt("ses_s");
        for (let i = 0; i < 2; i++) {
            const e = await oc.context("ses_s");
            expect(e.system.map((p) => p.text).join("\n")).toContain("OC-STEER-PROBE");
        }
        await oc.prompt("ses_other");
        expect((await oc.context("ses_other")).system.map((p) => p.text).join("\n")).not.toContain("OC-STEER-PROBE");
    });
    it("RF-OC-06b: before_agent_start receives the prompt text and the OpenCode session id", async () => {
        const seen = [];
        host.shim.api.on("before_agent_start", (ev) => { seen.push(ev); });
        await oc.prompt("ses_p", "refactor the parser");
        expect(seen.at(-1)).toMatchObject({ prompt: "refactor the parser", sessionId: "ses_p" });
    });
});
describe("RF-OC-10: session lifecycle events map to pi lifecycle events", () => {
    const recorder = (event) => {
        const got = [];
        host.shim.api.on(event, (ev, ctx) => { got.push({ ev, sid: ctx?.sessionManager?.getSessionId?.() }); });
        return got;
    };
    it("RF-OC-10: session.created -> session_start, session.compaction.ended -> session_compact, session.deleted -> session_end (with that session id)", async () => {
        const start = recorder("session_start");
        const compact = recorder("session_compact");
        const end = recorder("session_end");
        await oc.emitEvent({ type: "session.created", location: { directory: root }, data: { sessionID: "ses_life" } });
        await oc.emitEvent({ type: "session.compaction.ended", location: { directory: root }, data: { sessionID: "ses_life" } });
        await oc.emitEvent({ type: "session.deleted", location: { directory: root }, data: { sessionID: "ses_life" } });
        expect(start).toHaveLength(1);
        expect(start[0].sid).toBe("ses_life");
        expect(compact).toHaveLength(1);
        expect(end.map((x) => x.ev.sessionId)).toEqual(["ses_life"]);
    });
    it("RF-OC-10b: events of another location are ignored", async () => {
        const start = recorder("session_start");
        await oc.emitEvent({ type: "session.created", location: { directory: "/somewhere/else" }, data: { sessionID: "ses_x" } });
        expect(start).toHaveLength(0);
    });
    it("RF-OC-10c: cleanup stops the subscription and emits session_shutdown", async () => {
        const shut = recorder("session_shutdown");
        const start = recorder("session_start");
        await host.cleanup();
        expect(shut).toHaveLength(1);
        await oc.emitEvent({ type: "session.created", location: { directory: root }, data: { sessionID: "ses_after" } });
        expect(start).toHaveLength(0);
    });
});
describe("RF-OC-11: idle -> turn_end and pi's sendMessage delivery", () => {
    it("RF-OC-11: the idle hook emits turn_end for that session", async () => {
        const got = [];
        host.shim.api.on("turn_end", (ev) => { got.push(ev); });
        await oc.fire("session.experimental.idle", { sessionID: "ses_i", background: [] });
        expect(got.map((e) => e.sessionId)).toEqual(["ses_i"]);
    });
    it("RF-OC-11b: a triggerTurn message is admitted exactly once as a synthetic message of the idle session (wakes it)", async () => {
        host.shim.api.sendMessage({ content: "WAKE-PROBE" }, { triggerTurn: true });
        await oc.fire("session.experimental.idle", { sessionID: "ses_w", background: [] });
        await oc.fire("session.experimental.idle", { sessionID: "ses_w", background: [] });
        expect(oc.synthetic.filter((s) => s.text.includes("WAKE-PROBE"))).toEqual([{ sessionID: "ses_w", text: "WAKE-PROBE" }]);
    });
    it("RF-OC-11c: a non-triggering message never wakes the session; it reaches the model on the next prompt of that session", async () => {
        host.shim.api.sendMessage({ content: "QUIET-PROBE" });
        await oc.fire("session.experimental.idle", { sessionID: "ses_q", background: [] });
        expect(oc.synthetic.some((s) => s.text.includes("QUIET-PROBE"))).toBe(false);
        await oc.prompt("ses_q");
        expect((await oc.context("ses_q")).system.map((p) => p.text).join("\n")).toContain("QUIET-PROBE");
    });
});
