// src/repl/sbcl-session.ts
// Long-lived SBCL/Common Lisp session with one nonce-framed request per tool call.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { currentMcpTurn } from "../mcp/turn-budget.js";
import { resetLearnerPipelineForTests } from "./learner-pipeline.js";
import { stopConsolidationsForTests } from "./learning-telemetry.js";
const BRIDGE_PATH = resolve(fileURLToPath(import.meta.url), "../../sbcl/bridge.lisp");
const HELPERS_PATH = resolve(dirname(BRIDGE_PATH), "helpers.lisp");
/** RNF-3101: a frame past this size fails fast instead of waiting for the turn timeout. */
const MAX_FRAME_CHARS = 32 * 1024 * 1024;
const FRAME_HEAD = "<<LISPREPL:";
const DECODE = { "\\": "\\", n: "\n", r: "\r", g: ">" };
let cleanupRegistered = false;
function registerGlobalCleanup() {
    if (cleanupRegistered)
        return;
    cleanupRegistered = true;
    // RF-3103: never SIGINT/SIGTERM — a listener there disables Node's default exit. A child
    // whose host died by signal still exits on stdin EOF.
    for (const ev of ["exit", "beforeExit"]) {
        process.on(ev, () => { for (const session of sessions.values())
            session.kill(); });
    }
}
export class SbclReplSession {
    opts;
    child = null;
    buf = "";
    pending = new Map();
    projectRoot;
    statePath;
    constructor(projectRoot = process.cwd(), opts = {}) {
        this.opts = opts;
        const candidate = resolve(projectRoot || process.cwd());
        const rootExists = existsSync(candidate) && statSync(candidate).isDirectory();
        this.projectRoot = rootExists ? candidate : process.cwd();
        // Unit tests may use logical names rather than directories; don't persist
        // those sessions into the repository's real .agent state.
        this.statePath = rootExists ? join(candidate, ".agent", "snapshots", "agent_state.json") : null;
    }
    start() {
        if (this.child)
            return;
        if (!existsSync(BRIDGE_PATH))
            throw new Error("SBCL bridge not found at " + BRIDGE_PATH);
        if (!existsSync(HELPERS_PATH))
            throw new Error("SBCL helpers not found at " + HELPERS_PATH);
        const bin = process.env.POLYREPL_SBCL ?? "sbcl";
        const env = { ...process.env };
        if (this.statePath) {
            mkdirSync(dirname(this.statePath), { recursive: true });
            env.POLYREPL_AGENT_STATE_PATH = this.statePath;
        }
        else {
            delete env.POLYREPL_AGENT_STATE_PATH;
        }
        const child = spawn(bin, ["--noinform", "--disable-ldb", "--script", BRIDGE_PATH], {
            cwd: this.projectRoot,
            env,
            stdio: ["pipe", "pipe", "pipe"],
        });
        this.child = child;
        child.stderr?.on("data", (chunk) => {
            if (this.child !== child)
                return;
            const message = chunk.toString("utf8").trim();
            if (message)
                process.stderr.write("[lisprepl] " + message + "\n");
        });
        // RF-3101: stream decoding keeps a multi-byte character split across chunks intact.
        child.stdout?.setEncoding("utf8");
        child.stdout?.on("data", (text) => {
            // Ignore bytes from a timed-out/replaced process; each child owns its protocol stream.
            if (this.child !== child)
                return;
            this.buf += text;
            // Payloads never contain `>` (RF-3101), so only a chunk with `>` can complete a frame.
            if (text.includes(">"))
                this.drainSentinels();
            this.boundBuffer();
        });
        child.on("error", (error) => {
            // An old child's close/error events must not reject the replacement child's turns.
            if (this.child !== child)
                return;
            this.child = null;
            this.rejectPending(error.message);
        });
        child.on("close", (code, signal) => {
            if (this.child !== child)
                return;
            this.child = null;
            if (this.pending.size) {
                this.rejectPending("bridge closed (code=" + (code ?? "null") + ", signal=" + (signal ?? "none") + ")");
            }
        });
    }
    /** RF-SEAM-01: live bridge pid; undefined before the spawn and after kill(). */
    get pid() {
        return this.child?.pid;
    }
    /** RF-3102: drop frameless noise, but never trim an in-flight frame (that loses its header). */
    boundBuffer() {
        if (this.buf.length <= 1_000_000)
            return;
        // Already anchored on a frame: skip the rescan (it would make a large frame O(n^2)).
        if (!this.buf.startsWith(FRAME_HEAD)) {
            const head = this.buf.lastIndexOf(FRAME_HEAD);
            this.buf = head >= 0 ? this.buf.slice(head) : this.buf.slice(-64_000);
        }
        if (this.buf.length > MAX_FRAME_CHARS) {
            this.rejectPending("output too large (frame > " + MAX_FRAME_CHARS + " chars)");
            this.kill();
        }
    }
    rejectPending(message) {
        for (const callback of this.pending.values())
            callback({ ok: false, value: "", error: message });
        this.pending.clear();
    }
    drainSentinels() {
        const re = /<<LISPREPL:([0-9a-f]+):(OK|ERR):([\s\S]*?)>>/g;
        let match;
        while ((match = re.exec(this.buf)) !== null) {
            const [, nonce, kind, payload] = match;
            this.buf = this.buf.slice(match.index + match[0].length);
            re.lastIndex = 0;
            const callback = this.pending.get(nonce);
            if (!callback)
                continue;
            this.pending.delete(nonce);
            // RF-3101: exact inverse of the bridge escapes, in one pass.
            const decoded = payload.replace(/\\([\\nrg])/g, (_, c) => DECODE[c]);
            callback(kind === "OK"
                ? { ok: true, value: decoded }
                : { ok: false, value: "", error: decoded });
        }
    }
    async execute(code, timeoutMs = 30_000, signal) {
        if (signal?.aborted)
            return { ok: false, value: "", error: "cancelled" };
        this.start();
        const child = this.child;
        if (!child?.stdin?.writable)
            return { ok: false, value: "", error: "session not writable" };
        const nonce = randomBytes(8).toString("hex");
        const frame = nonce + " b64:" + Buffer.from(this.withMcpTurn(code), "utf8").toString("base64") + "\n";
        return new Promise((resolvePromise) => {
            let settled = false;
            const finish = (result) => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(timer);
                signal?.removeEventListener("abort", onAbort);
                resolvePromise(result);
            };
            const onAbort = () => {
                this.pending.delete(nonce);
                finish({ ok: false, value: "", error: "cancelled" });
                if (this.child === child)
                    this.kill();
            };
            const timer = setTimeout(() => {
                if (!this.pending.has(nonce))
                    return;
                this.pending.delete(nonce);
                finish({ ok: false, value: "", error: "timeout after " + timeoutMs + "ms" });
                // A blocked interpreter cannot consume another frame: kill it so later turns recover.
                if (this.child === child)
                    this.kill();
            }, timeoutMs);
            this.pending.set(nonce, finish);
            signal?.addEventListener("abort", onAbort, { once: true });
            if (signal?.aborted) {
                onAbort();
                return;
            }
            child.stdin.write(frame, "utf8", (error) => {
                if (!error)
                    return;
                const callback = this.pending.get(nonce);
                if (callback) {
                    this.pending.delete(nonce);
                    callback({ ok: false, value: "", error: error.message });
                }
            });
        });
    }
    /**
     * RF-NMCP-020: `mcp-call` shells out to the one-shot CLI, so the per-turn
     * budget travels via the process environment (`sb-posix:setenv`, inherited by
     * `uiop:run-program`). A leading form keeps the user code's last value intact
     * and resets stale values when a non-polyrepl caller uses the session.
     */
    withMcpTurn(code) {
        const turn = this.opts.mcpTurnProvider?.() ?? null;
        const q = (value) => '"' + value.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
        const id = q(turn?.id ?? "");
        const dir = q(turn?.dir ?? "");
        // RF-CONF-08: republish the channel env per turn (pooled session / late broker).
        const sock = q(this.opts.mcpSocketProvider?.() ?? "");
        const token = q(this.opts.mcpSocketTokenProvider?.() ?? "");
        return (`(progn (sb-posix:setenv "POLYREPL_MCP_TURN_ID" ${id} 1) (sb-posix:setenv "POLYREPL_MCP_TURN_DIR" ${dir} 1)` +
            ` (sb-posix:setenv "POLYREPL_MCP_SOCK" ${sock} 1) (sb-posix:setenv "POLYREPL_MCP_SOCK_TOKEN" ${token} 1) nil)\n${code}`);
    }
    kill() {
        const child = this.child;
        this.child = null;
        this.buf = "";
        child?.kill("SIGKILL");
        this.rejectPending("killed");
    }
}
const sessions = new Map();
export function getSbclSession(projectRoot = "") {
    registerGlobalCleanup();
    let session = sessions.get(projectRoot);
    if (!session || !session["child"]) {
        session = new SbclReplSession(projectRoot, {
            mcpTurnProvider: () => currentMcpTurn(),
            mcpSocketProvider: () => process.env.POLYREPL_MCP_SOCK ?? null,
            mcpSocketTokenProvider: () => process.env.POLYREPL_MCP_SOCK_TOKEN ?? null,
        });
        sessions.set(projectRoot, session);
    }
    return session;
}
export function resetSbclSessionsForTests() {
    stopConsolidationsForTests();
    for (const session of sessions.values())
        session.kill();
    sessions.clear();
    // The Lisp turns run the shared learner pipeline too; stop its background
    // recommend worker and detached consolidation writer so teardown never races
    // them (ENOTEMPTY).
    resetLearnerPipelineForTests();
}
