// RF-OC-TUI-01..06 (P4): the OpenCode TUI part opens a native `/polyrepl` picker built from the SAME
// panel model pi and Claude Code use, applies the chosen row through the plugin's RPC (`polyrepl.panel`,
// implemented by the server part over the shim) and confirms with a toast. Server part, shim, panel and
// state files are real; only OpenCode's TUI context and RPC transport are faked (in-process).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createOpenCodeHost } from "../../../src/opencode/plugin.js";
import polyreplTui, { POLYREPL_MENU_COMMAND, openPolyreplMenu } from "../../../src/opencode/tui.js";
import { PolyreplRpc } from "../../../src/opencode/rpc.js";
import { recallLearningActive, rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { recallLanguage, rememberLanguage } from "../../../src/tools/polyrepl.js";
import { useReplScriptMode } from "../../helpers/repl-script-mode.js";
import { rmrf } from "../../helpers/tmpdir.js";
const roots = [];
const cleanups = [];
let root = "";
const prevRlm = process.env.LUAREPL_RLM;
/** Server part with a fake `ctx.rpc.register`; returns the registered handlers. */
async function server() {
    const handlers = new Map();
    const ctx = {
        location: { directory: root },
        tool: { transform: async (cb) => { cb({ add: () => undefined }); return {}; } },
        command: { transform: async (cb) => { cb({ add: () => undefined }); return {}; } },
        session: { synthetic: async () => ({}) },
        rpc: { register: async (def, h) => { handlers.set(def.id, h); return { dispose: async () => undefined, events: { emit: async () => undefined } }; } },
    };
    const host = await createOpenCodeHost(ctx);
    cleanups.push(host.cleanup);
    return handlers;
}
/** TUI context whose client.rpc reaches the server handlers in-process; `picks` drives the select dialog. */
function tui(handlers, picks) {
    const selects = [];
    const toasts = [];
    const layers = [];
    const calls = [];
    const context = {
        client: {
            rpc: (def) => {
                const h = handlers.get(def.id);
                return Object.fromEntries(Object.keys(def.methods).map((m) => [m, async (input) => {
                        calls.push({ method: m, input });
                        if (!h)
                            throw new Error(`rpc.not_found ${def.id}`);
                        return h[m](input, { signal: new AbortController().signal, error: (t, msg) => new Error(`${t}: ${msg}`) });
                    }]));
            },
        },
        ui: {
            dialog: { select: async (o) => { selects.push(o); return picks.shift(); } },
            toast: { show: (t) => { toasts.push(t); } },
        },
        keymap: { layer: (f) => { layers.push(f()); return () => undefined; } },
    };
    return { context, selects, toasts, layers, calls };
}
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-oc-tui-"));
    roots.push(root);
    useReplScriptMode(root);
    rememberLearningActive(false, root);
    rememberLanguage("js", root);
    process.env.LUAREPL_RLM = "0";
});
afterAll(async () => {
    for (const c of cleanups)
        await c();
    for (const r of roots)
        rmrf(r);
    if (prevRlm === undefined)
        delete process.env.LUAREPL_RLM;
    else
        process.env.LUAREPL_RLM = prevRlm;
});
describe("RF-OC-TUI: native /polyrepl picker in the OpenCode TUI", () => {
    it("RF-OC-TUI-01: the TUI part registers one palette + slash command that opens the picker (its own id, no server import)", async () => {
        const t = tui(new Map(), []);
        await polyreplTui.setup(t.context);
        expect(typeof polyreplTui.id).toBe("string");
        expect(polyreplTui.id).not.toBe("polyrepl");
        const cmds = t.layers.flatMap((l) => l.commands);
        const menu = cmds.filter((c) => c.id === POLYREPL_MENU_COMMAND);
        expect(menu).toHaveLength(1);
        expect(menu[0].palette).toBe(true);
        expect(menu[0].slash?.name).toMatch(/^polyrepl/);
        expect(menu[0].slash?.name).not.toBe("polyrepl");
        expect(typeof menu[0].run).toBe("function");
    });
    it("RF-OC-TUI-02: picking `toggle.learning` flips the flag pi reads, toasts the new value, and Escape closes the picker", async () => {
        const t = tui(await server(), ["toggle.learning", undefined]);
        await openPolyreplMenu(t.context);
        expect(recallLearningActive(root)).toBe(true);
        expect(t.selects).toHaveLength(2);
        expect(t.toasts).toHaveLength(1);
        expect(t.toasts[0].variant).toBe("success");
        expect(String(t.toasts[0].message)).toMatch(/learn/i);
        expect(String(t.toasts[0].message)).toContain("✓");
    });
    it("RF-OC-TUI-03: the picker lists every actionable row (toggles, cycles, knobs) under its page heading, never readouts or commands", async () => {
        const t = tui(await server(), [undefined]);
        await openPolyreplMenu(t.context);
        const values = t.selects[0].options.map((o) => o.value);
        for (const id of ["toggle.builtin", "toggle.extension", "toggle.learning", "toggle.repl", "toggle.locale", "knob.learning.topk", "knob.learning.mode"])
            expect(values, id).toContain(id);
        expect(values.some((v) => v.startsWith("cmd.") || v.startsWith("status."))).toBe(false);
        for (const o of t.selects[0].options) {
            expect(typeof o.category, o.value).toBe("string");
            expect(typeof o.description, o.value).toBe("string");
        }
    });
    it("RF-OC-TUI-04: a cycle row advances one step (repl js -> next language) — the same state file pi reads", async () => {
        const t = tui(await server(), ["toggle.repl", undefined]);
        await openPolyreplMenu(t.context);
        expect(recallLanguage(root)).not.toBe("js");
    });
    it("RF-OC-TUI-05: the server RPC rejects an unknown row or an invalid delta without changing any state", async () => {
        const h = (await server()).get(PolyreplRpc.id);
        const c = { signal: new AbortController().signal, error: (t, m) => new Error(`${t}: ${m}`) };
        await expect(h.panel({ rowId: "toggle.nope", delta: 0 }, c)).rejects.toThrow(/unknown row/);
        await expect(h.panel({ rowId: "cmd.builtin", delta: 0 }, c)).rejects.toThrow(/unknown row/);
        await expect(h.panel({ rowId: "toggle.learning", delta: 7 }, c)).rejects.toThrow(/delta/);
        expect(recallLearningActive(root)).toBe(false);
        const ok = await h.panel({}, c);
        expect(ok.model.pages.length).toBeGreaterThan(0);
    });
    it("RF-OC-TUI-06: when the server part is unreachable the picker reports an error toast instead of rejecting", async () => {
        const t = tui(new Map(), ["toggle.learning"]);
        await expect(openPolyreplMenu(t.context)).resolves.toBeUndefined();
        expect(t.toasts.at(-1)?.variant).toBe("error");
        expect(t.selects).toHaveLength(0);
    });
    it("RF-OC-TUI-07: the RPC contract is a valid OpenCode definition (object schemas, events map, no reserved error names)", () => {
        expect(PolyreplRpc.id).toBe("polyrepl");
        expect(PolyreplRpc.events).toEqual({});
        for (const m of Object.values(PolyreplRpc.methods)) {
            expect(m.input.type).toBe("object");
            expect(m.output.type).toBe("object");
            for (const e of Object.keys(m.errors ?? {}))
                expect(e.startsWith("rpc.")).toBe(false);
        }
    });
});
