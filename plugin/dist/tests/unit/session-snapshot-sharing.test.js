// RF-95: session-level JSON canonical snapshot path. The cross-language
// AGENT_STATE contract is satisfied by ALWAYS writing a canonical JSON file
// at .agent/snapshots/agent_state.json alongside the kernel-native repr, and
// by preferring JSON on restore.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../src/repl/session.js";
let root;
let luaSession = null;
let pySession = null;
beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-rf95-"));
});
afterEach(async () => {
    luaSession?.kill();
    pySession?.kill();
    luaSession = null;
    pySession = null;
    fs.rmSync(root, { recursive: true, force: true });
});
// @slow: real subprocess integration. Legitimate spawn cost.
describe("RF-95: canonical JSON snapshot path is shared across REPLs", () => {
    it("RF-95: persistSnapshot writes .agent/snapshots/agent_state.json (canonical JSON) alongside the kernel-native repr", async () => {
        luaSession = await ReplSession.start({ projectRoot: root });
        await luaSession.execute('AGENT_STATE["x"] = 42', { timeoutMs: 8000 });
        await luaSession.persistSnapshot({ timeoutMs: 8000 });
        // Both files must exist after a single persist
        expect(fs.existsSync(path.join(root, ".agent/snapshots/agent_state.lua"))).toBe(true);
        expect(fs.existsSync(path.join(root, ".agent/snapshots/agent_state.json"))).toBe(true);
        // And the JSON must carry the value
        const json = JSON.parse(fs.readFileSync(path.join(root, ".agent/snapshots/agent_state.json"), "utf8"));
        expect(json.x).toBe(42);
    }, 30_000);
    it("RF-95: a key written via luarepl is readable from a fresh pyrepl session (JSON canonical is the bridge)", async () => {
        // 1. luarepl writes AGENT_STATE.x = 42 + persists
        luaSession = await ReplSession.start({ projectRoot: root });
        await luaSession.execute('AGENT_STATE["x"] = 42', { timeoutMs: 8000 });
        await luaSession.persistSnapshot({ timeoutMs: 8000 });
        luaSession.kill();
        luaSession = null;
        // 2. pyrepl starts fresh in the SAME project — must restore x=42 from the canonical JSON
        const { PythonBackend } = await import("../../src/repl/backend-python.js");
        pySession = await ReplSession.start({ projectRoot: root, backend: new PythonBackend() });
        const r = await pySession.execute('print(AGENT_STATE["x"])', { timeoutMs: 10_000 });
        expect(r.ok).toBe(true);
        const out = r.ok ? r.output : "";
        // The canonical JSON carried x=42 from the luarepl session — pyrepl sees it.
        expect(out).toMatch(/\b42\b/);
    }, 60_000);
    it("RF-95: a key written via pyrepl is readable from a fresh luarepl session (round trip)", async () => {
        const { PythonBackend } = await import("../../src/repl/backend-python.js");
        pySession = await ReplSession.start({ projectRoot: root, backend: new PythonBackend() });
        await pySession.execute('AGENT_STATE["y"] = "hello"', { timeoutMs: 10_000 });
        await pySession.persistSnapshot({ timeoutMs: 10_000 });
        pySession.kill();
        pySession = null;
        // luarepl starts fresh — must read y="hello" from the canonical JSON
        luaSession = await ReplSession.start({ projectRoot: root });
        const r = await luaSession.execute('print(AGENT_STATE["y"])', { timeoutMs: 8000 });
        expect(r.ok).toBe(true);
        const out = r.ok ? r.output : "";
        expect(out).toMatch(/hello/);
    }, 60_000);
    it("RF-95: native repr is restored as a fallback when the canonical JSON is absent (backward compat)", async () => {
        // Write a legacy native Lua snapshot with x=99 — NO JSON
        const snapDir = path.join(root, ".agent/snapshots");
        fs.mkdirSync(snapDir, { recursive: true });
        fs.writeFileSync(path.join(snapDir, "agent_state.lua"), 'AGENT_STATE = { ["x"] = 99 }\n');
        // No agent_state.json — the restore must fall back to the native repr.
        expect(fs.existsSync(path.join(snapDir, "agent_state.json"))).toBe(false);
        luaSession = await ReplSession.start({ projectRoot: root });
        const r = await luaSession.execute('return tostring(AGENT_STATE["x"])', { timeoutMs: 8000 });
        expect(r.ok).toBe(true);
        const rets = r.ok ? (r.returns ?? []) : [];
        expect(rets[0]).toBe("99");
    }, 30_000);
});
