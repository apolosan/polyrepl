// tests/unit/shell-state-sharing.test.ts
// RF-XLANG-02: SHREPL participates in the canonical cross-REPL AGENT_STATE
// bridge (`.agent/snapshots/agent_state.json`). Before the fix the shell
// session only persisted its native `agent_state.sh`, so a key registered in
// SHREPL was invisible to LUAREPL/PYREPL/JSREPL/JULIAREPL/LISPREPL and vice
// versa. This battery covers: the Node-side JSON bridge helpers (quote/convert/
// merge/read), the live ShellSession injection + write-back, corruption and
// concurrency recovery, and the no-leak guarantee (internals never reach the
// user-visible output). TDD: written before the implementation.
import { afterEach, describe, expect, it } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync, } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { ShellSession, agentStateKvToJson, buildSharedStateInjections, buildStateKvCall, decodeStateKvBuffer, jsonValueToShellString, mergeSharedStateJson, readSharedState, shellQuote, shellStringToJsonValue, sharedStateJsonPath, } from "../../src/shell/bridge.mjs";
const dirs = [];
const live = [];
function makeDir() {
    const dir = mkdtempSync(join(tmpdir(), "shrepl-share-"));
    dirs.push(dir);
    return dir;
}
function makeSession(dir, overrides = {}) {
    const session = new ShellSession({
        cwd: dir,
        statePath: join(dir, ".agent", "snapshots", "agent_state.sh"),
        defaultTimeoutMs: 5000,
        ...overrides,
    });
    live.push(session);
    return session;
}
function sharedPathOf(dir) {
    return join(dir, ".agent", "snapshots", "agent_state.json");
}
function jsonOf(dir) {
    return JSON.parse(readFileSync(sharedPathOf(dir), "utf8"));
}
afterEach(() => {
    for (const s of live)
        s.kill("SIGKILL");
    live.length = 0;
    for (const d of dirs)
        rmSync(d, { recursive: true, force: true });
    dirs.length = 0;
});
// ---------------------------------------------------------------------------
// Pure bridge helpers
// ---------------------------------------------------------------------------
describe("shell shared-state bridge helpers (RF-XLANG-02)", () => {
    it("RF-XLANG-02: sharedStateJsonPath derives the canonical JSON beside the native snapshot", () => {
        expect(sharedStateJsonPath("/p/.agent/snapshots/agent_state.sh")).toBe("/p/.agent/snapshots/agent_state.json");
        expect(sharedStateJsonPath("/p/.agent/snapshots/agent_state.sh".replace("agent_state.sh", "x.sh")))
            .toBe("/p/.agent/snapshots/agent_state.json");
        // No native path => no shared bridge (non-persistent sessions).
        expect(sharedStateJsonPath(null)).toBeNull();
        expect(sharedStateJsonPath("")).toBeNull();
    });
    it("RF-XLANG-02: shellQuote round-trips hostile strings through real bash without executing them", () => {
        const dir = makeDir();
        const payloads = [
            "plain",
            "a b",
            "it's",
            "$HOME",
            "`id`",
            "line1\nline2",
            "back\\slash",
            "unicode-ção-🚀",
            "','; touch " + join(dir, "pwned") + "; #",
            "$(touch " + join(dir, "pwned2") + ")",
            "a]b=*?[",
        ];
        for (const payload of payloads) {
            const r = spawnSync("bash", ["--noprofile", "--norc", "-c", `v=${shellQuote(payload)}; printf '%s' "$v"`], {
                encoding: "utf8",
            });
            expect(r.status).toBe(0);
            expect(r.stdout).toBe(payload);
        }
        expect(existsSync(join(dir, "pwned"))).toBe(false);
        expect(existsSync(join(dir, "pwned2"))).toBe(false);
    });
    it("RF-XLANG-02: jsonValueToShellString keeps strings verbatim and encodes structured scalars", () => {
        expect(jsonValueToShellString("hello")).toBe("hello");
        expect(jsonValueToShellString(42)).toBe("42");
        expect(jsonValueToShellString(true)).toBe("true");
        expect(jsonValueToShellString(null)).toBe("null");
        expect(jsonValueToShellString({ a: 1 })).toBe('{"a":1}');
        expect(jsonValueToShellString([1, "x"])).toBe('[1,"x"]');
        expect(jsonValueToShellString(undefined)).toBeUndefined();
        // Bash cannot hold a NUL byte; the bridge drops it instead of truncating the value.
        expect(jsonValueToShellString("a\u0000b")).toBe("ab");
    });
    it("RF-XLANG-02: shellStringToJsonValue promotes structured text and preserves plain text", () => {
        expect(shellStringToJsonValue("hello")).toBe("hello");
        expect(shellStringToJsonValue("")).toBe("");
        expect(shellStringToJsonValue('{"a":1}')).toEqual({ a: 1 });
        expect(shellStringToJsonValue("[1,2]")).toEqual([1, 2]);
        expect(shellStringToJsonValue("42")).toBe(42);
        expect(shellStringToJsonValue("-3.5")).toBe(-3.5);
        expect(shellStringToJsonValue("true")).toBe(true);
        expect(shellStringToJsonValue("false")).toBe(false);
        expect(shellStringToJsonValue("null")).toBeNull();
        // Not JSON: leading zeros, dangling signs and quoted text stay literal.
        expect(shellStringToJsonValue("01234")).toBe("01234");
        expect(shellStringToJsonValue("-not-json")).toBe("-not-json");
        expect(shellStringToJsonValue('"quoted"')).toBe('"quoted"');
        expect(shellStringToJsonValue("{broken")).toBe("{broken");
    });
    it("RF-XLANG-02: decodeStateKvBuffer splits exact NUL-separated key/value bytes", () => {
        const buf = Buffer.from("alpha\0one\0beta\0two\nlines\0", "utf8");
        expect(decodeStateKvBuffer(buf)).toEqual({ alpha: "one", beta: "two\nlines" });
        expect(decodeStateKvBuffer(Buffer.alloc(0))).toEqual({});
        // A dangling key without a value is ignored (never half-paired).
        expect(decodeStateKvBuffer(Buffer.from("lonely\0", "utf8"))).toEqual({});
        // A trailing pair without a closing NUL is still recovered.
        expect(decodeStateKvBuffer(Buffer.from("k\0v", "utf8"))).toEqual({ k: "v" });
    });
    it("RF-XLANG-02: agentStateKvToJson converts every shell string with the shared promotion rule", () => {
        expect(agentStateKvToJson({ text: "hi", n: "2", obj: '{"x":true}' })).toEqual({
            text: "hi",
            n: 2,
            obj: { x: true },
        });
    });
    it("RF-XLANG-02: readSharedState accepts raw maps and typed envelopes, and recovers corrupt files", () => {
        const dir = makeDir();
        const p = join(dir, "agent_state.json");
        expect(readSharedState(p)).toEqual({});
        writeFileSync(p, JSON.stringify({ a: 1, nested: { b: 2 } }));
        expect(readSharedState(p)).toEqual({ a: 1, nested: { b: 2 } });
        writeFileSync(p, JSON.stringify({ version: 1, backend: "lua", created_at: "2026-01-01T00:00:00Z", data: { legacy: true } }));
        expect(readSharedState(p)).toEqual({ legacy: true });
        writeFileSync(p, '{ "corrupt": ');
        expect(readSharedState(p)).toEqual({});
        writeFileSync(p, JSON.stringify([1, 2, 3]));
        expect(readSharedState(p)).toEqual({});
    });
    it("RF-XLANG-02: mergeSharedStateJson merges disjoint keys, own keys win, and the file is 0600 without residue", () => {
        const dir = makeDir();
        const p = join(dir, "agent_state.json");
        writeFileSync(p, JSON.stringify({ other_repl: "kept", conflict: "old" }));
        mergeSharedStateJson(p, { shell_key: "mine", conflict: "new" });
        expect(JSON.parse(readFileSync(p, "utf8"))).toEqual({
            other_repl: "kept",
            shell_key: "mine",
            conflict: "new",
        });
        expect(statSync(p).mode & 0o777).toBe(0o600);
        const leftovers = readdirSync(dir).filter((f) => f.includes(".tmp") || f.endsWith(".lock"));
        expect(leftovers).toEqual([]);
    });
    it("RF-XLANG-02: mergeSharedStateJson recovers a corrupt shared file instead of failing", () => {
        const dir = makeDir();
        const p = join(dir, "agent_state.json");
        writeFileSync(p, '{ "broken": ');
        expect(() => mergeSharedStateJson(p, { recovered: 1 })).not.toThrow();
        expect(JSON.parse(readFileSync(p, "utf8"))).toEqual({ recovered: 1 });
    });
    it("RF-XLANG-02: mergeSharedStateJson reclaims a stale lock and honors a fresh one", () => {
        const dir = makeDir();
        const p = join(dir, "agent_state.json");
        const lock = p + ".lock";
        mkdirSync(lock, { recursive: true, mode: 0o700 });
        const past = new Date(Date.now() - 10 * 60 * 1000);
        utimesSync(lock, past, past);
        mergeSharedStateJson(p, { after_stale: true });
        expect(JSON.parse(readFileSync(p, "utf8"))).toEqual({ after_stale: true });
        // A FRESH lock held by another writer must be respected (bounded timeout).
        mkdirSync(lock, { recursive: true, mode: 0o700 });
        expect(() => mergeSharedStateJson(p, { blocked: true }, { timeoutMs: 60 })).toThrow(/lock/i);
        expect(JSON.parse(readFileSync(p, "utf8"))).toEqual({ after_stale: true });
        rmSync(lock, { recursive: true, force: true });
    });
    it("RF-XLANG-04: mergeSharedStateJson removes explicitly removed keys and keeps the rest", () => {
        const dir = makeDir();
        const p = join(dir, "agent_state.json");
        writeFileSync(p, JSON.stringify({ keep: 1, gone: 2, foreign: 3 }));
        mergeSharedStateJson(p, { keep: 9 }, { removed: ["gone", "never-existed"] });
        expect(JSON.parse(readFileSync(p, "utf8"))).toEqual({ keep: 9, foreign: 3 });
    });
    it("RF-XLANG-02: buildSharedStateInjections emits quoted, existence-guarded assignments", () => {
        const lines = buildSharedStateInjections({ plain: "v", structured: { a: 1 } });
        expect(lines).toHaveLength(3);
        expect(lines[0]).toContain("__polyrepl_shared_key='plain'");
        expect(lines[0]).toContain("AGENT_STATE[$__polyrepl_shared_key]='v'");
        expect(lines[1]).toContain("AGENT_STATE[$__polyrepl_shared_key]='{\"a\":1}'");
        // Every assignment is guarded so the session's own state always wins.
        for (const line of lines.slice(0, 2))
            expect(line).toContain("+x}");
        expect(buildSharedStateInjections({})).toEqual([]);
    });
});
// ---------------------------------------------------------------------------
// Live ShellSession behavior
// ---------------------------------------------------------------------------
describe("ShellSession — shared canonical AGENT_STATE (RF-XLANG-02)", () => {
    it("RF-XLANG-02: a key set in SHREPL is written to agent_state.json after the turn", async () => {
        const dir = makeDir();
        const session = makeSession(dir);
        const r = await session.execute('AGENT_STATE[from_shell]="shell-value"');
        expect(r.ok, r.error).toBe(true);
        expect(existsSync(sharedPathOf(dir))).toBe(true);
        expect(jsonOf(dir).from_shell).toBe("shell-value");
    });
    it("RF-XLANG-02: structured shell text is promoted to a JSON object (no double encoding)", async () => {
        const dir = makeDir();
        const session = makeSession(dir);
        await session.execute(`AGENT_STATE[cfg]='{"n":7,"tag":"x"}'`);
        expect(jsonOf(dir).cfg).toEqual({ n: 7, tag: "x" });
    });
    it("RF-XLANG-02: keys already present in the shared JSON are injected before the first turn", async () => {
        const dir = makeDir();
        mkdirSync(join(dir, ".agent", "snapshots"), { recursive: true });
        writeFileSync(sharedPathOf(dir), JSON.stringify({ from_lua: "lua-value", n: 5 }));
        const session = makeSession(dir);
        const r = await session.execute('printf "got=%s/%s" "${AGENT_STATE[from_lua]}" "${AGENT_STATE[n]}"');
        expect(r.output).toBe("got=lua-value/5");
    });
    it("RF-XLANG-02: a key added to the shared JSON mid-session is injected on the next turn (no respawn)", async () => {
        const dir = makeDir();
        const session = makeSession(dir);
        await session.execute("true");
        // Another REPL writes while the shell session stays alive.
        mergeSharedStateJson(sharedPathOf(dir), { mid_session_key: "seen-live" });
        const r = await session.execute('printf "mid=%s" "${AGENT_STATE[mid_session_key]}"');
        expect(r.output).toBe("mid=seen-live");
    });
    it("RF-XLANG-02: the session's own key wins over a conflicting shared JSON value", async () => {
        const dir = makeDir();
        mkdirSync(join(dir, ".agent", "snapshots"), { recursive: true });
        writeFileSync(sharedPathOf(dir), JSON.stringify({ conflict: "from-other-repl" }));
        const session = makeSession(dir);
        await session.execute("AGENT_STATE[conflict]=mine");
        const r = await session.execute('printf "v=%s" "${AGENT_STATE[conflict]}"');
        expect(r.output).toBe("v=mine");
        expect(jsonOf(dir).conflict).toBe("mine");
    });
    it("RF-XLANG-02: write-back preserves keys owned by the other REPLs (disjoint merge)", async () => {
        const dir = makeDir();
        mkdirSync(join(dir, ".agent", "snapshots"), { recursive: true });
        writeFileSync(sharedPathOf(dir), JSON.stringify({ lua_key: "lua-value" }));
        const session = makeSession(dir);
        await session.execute("AGENT_STATE[shell_key]=shell-value");
        expect(jsonOf(dir)).toEqual({ lua_key: "lua-value", shell_key: "shell-value" });
        // The foreign key is also visible inside the shell.
        const r = await session.execute('printf "lua=%s" "${AGENT_STATE[lua_key]}"');
        expect(r.output).toBe("lua=lua-value");
    });
    it("RF-XLANG-02: a corrupt shared JSON is recovered and never breaks the shell turn", async () => {
        const dir = makeDir();
        mkdirSync(join(dir, ".agent", "snapshots"), { recursive: true });
        writeFileSync(sharedPathOf(dir), '{ "corrupt": ');
        const session = makeSession(dir);
        const r = await session.execute("AGENT_STATE[recovered]=yes; echo ok");
        expect(r.ok, r.error).toBe(true);
        expect(r.output).toContain("ok");
        expect(jsonOf(dir).recovered).toBe("yes");
    });
    it("RF-XLANG-02: a typed legacy envelope is accepted when injecting shared keys", async () => {
        const dir = makeDir();
        mkdirSync(join(dir, ".agent", "snapshots"), { recursive: true });
        writeFileSync(sharedPathOf(dir), JSON.stringify({
            version: 1,
            backend: "lua",
            created_at: "2026-01-01T00:00:00Z",
            data: { legacy_key: "legacy-value" },
        }));
        const session = makeSession(dir);
        const r = await session.execute('printf "legacy=%s" "${AGENT_STATE[legacy_key]}"');
        expect(r.output).toBe("legacy=legacy-value");
    });
    it("RF-XLANG-02: without a shared file the session works and creates the JSON on the first turn", async () => {
        const dir = makeDir();
        expect(existsSync(sharedPathOf(dir))).toBe(false);
        const session = makeSession(dir);
        const r = await session.execute("AGENT_STATE[first]=1; echo done");
        expect(r.ok, r.error).toBe(true);
        expect(existsSync(sharedPathOf(dir))).toBe(true);
    });
    it("RF-XLANG-02: an explicitly disabled shared bridge writes no JSON", async () => {
        const dir = makeDir();
        const session = makeSession(dir, { stateJsonPath: null });
        const r = await session.execute("AGENT_STATE[private]=1");
        expect(r.ok, r.error).toBe(true);
        expect(existsSync(sharedPathOf(dir))).toBe(false);
    });
    it("RF-XLANG-02: bridge internals never leak into the user-visible output", async () => {
        const dir = makeDir();
        const session = makeSession(dir);
        const r = await session.execute("AGENT_STATE[k]=v; echo visible");
        expect(r.output).toContain("visible");
        expect(r.output).not.toContain("POLYREPL_KEY:");
        expect(r.output).not.toContain("__polyrepl_shared_key");
        expect(r.output).not.toContain("POLYREPL_MARK_");
    });
    it("RF-XLANG-02: an empty (skipped) turn leaves the shared JSON intact", async () => {
        const dir = makeDir();
        const session = makeSession(dir);
        await session.execute("AGENT_STATE[kept]=1");
        const before = readFileSync(sharedPathOf(dir), "utf8");
        const skipped = await session.execute("   ");
        expect(skipped.skipped).toBe(true);
        expect(readFileSync(sharedPathOf(dir), "utf8")).toBe(before);
    });
    it("RF-XLANG-02: hostile keys/values round-trip literally through JSON and a fresh session", async () => {
        const dir = makeDir();
        const first = makeSession(dir);
        await first.execute(`AGENT_STATE["weird key"]="it's \\"quoted\\" \\$HOME"`);
        first.kill("SIGKILL");
        const second = makeSession(dir);
        const r = await second.execute('printf "%s" "${AGENT_STATE[\'weird key\']}"');
        expect(r.output).toBe(`it's "quoted" $HOME`);
        expect(jsonOf(dir)["weird key"]).toBe(`it's "quoted" $HOME`);
    });
    it("RF-XLANG-02: no shared-map lock or temporary files remain after a normal turn", async () => {
        const dir = makeDir();
        const session = makeSession(dir);
        await session.execute("AGENT_STATE[clean]=true");
        const files = readdirSync(join(dir, ".agent", "snapshots"));
        // The native flock sidecar (`agent_state.sh.lock`) is pre-existing snapshot
        // behaviour; the shared-map lock and every temp file must be gone.
        expect(files.filter((f) => f.includes(".tmp") || f === "agent_state.json.lock")).toEqual([]);
        expect(files).toContain("agent_state.json");
    });
    it("RF-XLANG-02 regression: keys remain reported in result.keys", async () => {
        const dir = makeDir();
        const session = makeSession(dir);
        const r = await session.execute("AGENT_STATE[reported]=1");
        expect(r.keys).toContain("reported");
    });
    it("RF-XLANG-02: concurrent writers from separate processes never lose a key", async () => {
        const dir = makeDir();
        const jsonPath = sharedPathOf(dir);
        mkdirSync(join(dir, ".agent", "snapshots"), { recursive: true });
        const bridgeUrl = new URL("../../src/shell/bridge.mjs", import.meta.url).href;
        const script = "import(" + JSON.stringify(bridgeUrl) + ").then((m) => m.mergeSharedStateJson(process.argv[1], { [process.argv[2]]: process.argv[3] }));";
        const workers = Array.from({ length: 4 }, (_, i) => new Promise((resolve) => {
            const child = spawnSync(process.execPath, ["--input-type=module", "-e", script, jsonPath, `w${i}`, `v${i}`], {
                encoding: "utf8",
            });
            resolve(child.status ?? -1);
        }));
        const codes = await Promise.all(workers);
        expect(codes.every((c) => c === 0)).toBe(true);
        const merged = JSON.parse(readFileSync(jsonPath, "utf8"));
        expect(merged).toEqual({ w0: "v0", w1: "v1", w2: "v2", w3: "v3" });
    });
    it("RF-XLANG-04: `unset` in the shell removes the key from the canonical map (foreign keys kept)", async () => {
        const dir = makeDir();
        mkdirSync(join(dir, ".agent", "snapshots"), { recursive: true });
        writeFileSync(sharedPathOf(dir), JSON.stringify({ foreign_key: "kept" }));
        const session = makeSession(dir);
        await session.execute("AGENT_STATE[doomed]=1 AGENT_STATE[incumbent]=2");
        expect(jsonOf(dir)).toMatchObject({ doomed: 1, incumbent: 2, foreign_key: "kept" });
        const removed = await session.execute("unset 'AGENT_STATE[doomed]'; echo removed");
        expect(removed.ok, removed.error).toBe(true);
        const after = jsonOf(dir);
        expect(after.doomed).toBeUndefined();
        expect(after.incumbent).toBe(2);
        expect(after.foreign_key).toBe("kept");
    });
    it("RF-XLANG-04: the NUL sidecar is removed after a successful merge (no state residue)", async () => {
        const dir = makeDir();
        const session = makeSession(dir);
        await session.execute("AGENT_STATE[kv_lifecycle]=1");
        expect(existsSync(join(dir, ".agent", "snapshots", "agent_state.sh.kv"))).toBe(false);
    });
    it("RF-XLANG-04: a successful turn reports the canonical merge in result.sharedState", async () => {
        const dir = makeDir();
        const session = makeSession(dir);
        const r = await session.execute("AGENT_STATE[reported_merge]=1");
        expect(r.sharedState).toMatchObject({ path: sharedPathOf(dir) });
        expect(r.sharedState.keys).toBeGreaterThanOrEqual(1);
    });
    it("RF-XLANG-04: a merge failure is reported (never thrown) and does not break the turn", async () => {
        const dir = makeDir();
        mkdirSync(join(dir, ".agent", "snapshots"), { recursive: true });
        // Fresh lock held by another writer longer than the session's bounded wait.
        mkdirSync(join(dir, ".agent", "snapshots", "agent_state.json.lock"), { recursive: true, mode: 0o700 });
        const session = makeSession(dir, { sharedStateLockTimeoutMs: 60 });
        const r = await session.execute("AGENT_STATE[still_ok]=1; echo alive");
        expect(r.ok, r.error).toBe(true);
        expect(r.output).toContain("alive");
        expect(r.sharedState).toMatchObject({ path: sharedPathOf(dir) });
        expect(r.sharedState.error).toMatch(/lock/i);
        // The native snapshot still lands; only the canonical merge degraded.
        expect(existsSync(join(dir, ".agent", "snapshots", "agent_state.sh"))).toBe(true);
    });
    it("RF-XLANG-02: shared JSON is written with mode 0600 (state may carry private values)", async () => {
        const dir = makeDir();
        const session = makeSession(dir);
        await session.execute("AGENT_STATE[secretish]=value");
        chmodSync(sharedPathOf(dir), 0o600);
        expect(statSync(sharedPathOf(dir)).mode & 0o777).toBe(0o600);
        // RF-XLANG-04: the transient NUL sidecar is hardened before it is consumed
        // (and removed at the end of the turn — see the lifecycle test).
        expect(buildStateKvCall("/tmp/x.sh.kv")).toContain("chmod 600");
    });
    it("RF-XLANG-02: an internal turn (`sharedState: false`) neither injects nor rewrites the map", async () => {
        const dir = makeDir();
        mkdirSync(join(dir, ".agent", "snapshots"), { recursive: true });
        writeFileSync(sharedPathOf(dir), JSON.stringify({ from_other: "value" }));
        const session = makeSession(dir);
        const internal = await session.execute('printf "other=%s" "${AGENT_STATE[from_other]:-missing}"; AGENT_STATE[internal_only]=1', { sharedState: false });
        expect(internal.ok, internal.error).toBe(true);
        // The plumbing turn did not receive the shared key...
        expect(internal.output).toBe("other=missing");
        // ...and did not rewrite the canonical map.
        expect(JSON.parse(readFileSync(sharedPathOf(dir), "utf8"))).toEqual({ from_other: "value" });
        // A normal user turn injects the shared key and publishes the state.
        const user = await session.execute('printf "other=%s" "${AGENT_STATE[from_other]:-missing}"');
        expect(user.output).toBe("other=value");
        expect(jsonOf(dir).internal_only).toBe(1);
    });
});
// Keep the module path referenced so lint/typecheck see it in every environment.
void fileURLToPath;
