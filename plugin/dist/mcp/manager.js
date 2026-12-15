// src/mcp/manager.ts
//
// RF-NMCP-004/009/011/016 + RNF-NMCP-005/009/010: the MCP Facade.
//
// Owns the connection lifecycle for every configured server:
//   - lazy connect (audit P-05: nothing is spawned before first use),
//   - single-flight per server,
//   - idle stop (default 10 min) with reconnect on demand,
//   - circuit breaker (3 consecutive failures -> 60 s cooldown),
//   - tool catalog cached in `.agent/mcp/catalog.json` so declaring tools to
//     sub-LLMs does not force eager connects,
//   - redacted journal events (never env/headers/args values).
//
// RF-NMCP-021/022/023 (field defect 2026-10-20): a server that completes
// `initialize` but never answers `tools/list` used to block `declaredTools()`
// for the full per-server timeout on EVERY call, and the failure was neither
// remembered nor journaled. Because the sub-LLM tool hooks call
// `declaredTools()` once per sub-LLM call (4 per turn), one mute server added
// ~241 s of dead wait to every turn. Declaration now (a) is bounded by a total
// budget with a fair per-server slice, (b) remembers a failed server for a
// cooldown window so it is skipped without any I/O, and (c) journals the
// failure instead of swallowing it.
import * as fs from "node:fs";
import * as path from "node:path";
import { loadMcpConfig } from "./config.js";
import { appendEvent } from "../repl/journal.js";
import { consumeUnsafeConfirm } from "../repl/unsafe-confirm.js";
import { declaredToolsFor, DEFAULT_MAX_DECLARED_TOOLS, } from "./registry.js";
import { HttpTransport, McpTransportError, StdioTransport, } from "./transport.js";
import { consumeMcpTurnCall, refundMcpTurnCall } from "./turn-budget.js";
const DEFAULT_IDLE_MS = 600_000;
const BREAKER_THRESHOLD = 3;
const BREAKER_COOLDOWN_MS = 60_000;
const CATALOG_FILE = "catalog.json";
/**
 * RF-NMCP-022: total budget for one declaration pass. Chosen well below the
 * per-server request timeout (60 s) so a mute server cannot inflate a turn;
 * a healthy local server needs < 5 s even on a cold start.
 */
export const DEFAULT_DECLARE_BUDGET_MS = 3_000;
/**
 * RF-NMCP-021: how long a server that failed during declaration stays skipped.
 * Long enough to cover the four sub-LLM calls of a turn and several turns,
 * short enough that a transient failure recovers within a session.
 */
export const DEFAULT_DECLARE_COOLDOWN_MS = 300_000;
export class McpManager {
    options;
    connections = new Map();
    connecting = new Map();
    states = new Map();
    calls = 0;
    sweepTimer = null;
    constructor(options) {
        this.options = options;
        if (options.autoSweep !== false) {
            const interval = Math.max(options.idleMs ?? DEFAULT_IDLE_MS, 1000);
            this.sweepTimer = setInterval(() => void this.sweepIdle(), interval);
            this.sweepTimer.unref?.();
        }
    }
    now() {
        return this.options.now ? this.options.now() : Date.now();
    }
    config() {
        if (this.options.loadConfig)
            return this.options.loadConfig();
        return loadMcpConfig({ projectRoot: this.options.projectRoot });
    }
    journal(entry) {
        const journalPath = this.options.journalPath ?? path.join(this.options.projectRoot, ".agent", "events.log");
        try {
            appendEvent(journalPath, entry);
        }
        catch {
            /* journaling is best-effort — never break a call */
        }
    }
    state(name) {
        let state = this.states.get(name);
        if (!state) {
            state = { failures: 0, cooldownUntil: 0, declareCooldownUntil: 0 };
            this.states.set(name, state);
        }
        return state;
    }
    /**
     * RF-NMCP-022: resolve `p` within `budgetMs`, or reject with a typed timeout.
     *
     * The underlying operation is deliberately NOT cancelled: StdioTransport
     * closes its own socket when its request timer fires, so the loser settles on
     * its own and nothing is leaked unbounded. This is what makes the budget
     * independent of the transport implementation (and therefore testable with an
     * injected transport that ignores the timeout argument).
     */
    async withinBudget(p, budgetMs, label) {
        let timer;
        try {
            return await Promise.race([
                p,
                new Promise((_resolve, reject) => {
                    timer = setTimeout(() => reject(new McpTransportError("timeout", `${label} exceeded the declaration budget of ${budgetMs}ms`)), Math.max(1, budgetMs));
                    timer.unref?.();
                }),
            ]);
        }
        finally {
            if (timer)
                clearTimeout(timer);
        }
    }
    listServers() {
        const catalog = this.readCatalogAll();
        return this.config().servers.map((cfg) => {
            const conn = this.connections.get(cfg.name);
            const live = conn?.tools;
            const cached = live ? null : catalog[cfg.name]?.tools;
            return {
                name: cfg.name,
                transport: cfg.transport,
                enabled: cfg.enabled,
                hidden: cfg.hidden,
                needsAuth: cfg.needsAuth,
                directTools: cfg.directTools,
                connected: conn !== undefined,
                // RF-NMCP-019: the persisted catalog feeds the count when offline, so
                // the [MCP] section names the tools from the second session onward.
                toolCount: live?.length ?? (Array.isArray(cached) ? cached.length : 0),
                source: cfg.source,
            };
        });
    }
    stats() {
        return { live: this.connections.size, calls: this.calls };
    }
    createTransport(cfg) {
        if (this.options.transportFactory)
            return this.options.transportFactory(cfg);
        return cfg.transport === "http"
            ? new HttpTransport(cfg)
            : new StdioTransport(cfg, { projectRoot: this.options.projectRoot, connectTimeoutMs: this.options.connectTimeoutMs });
    }
    /**
     * Single-flight connect: concurrent callers share one attempt.
     *
     * @param budgetMs RF-NMCP-022: when supplied, the `tools/list` request uses
     *   `min(cfg.timeoutMs, budgetMs)` so a bounded declaration closes the real
     *   transport promptly instead of leaving it to the full per-server timeout.
     */
    async connect(name, budgetMs) {
        const existing = this.connections.get(name);
        if (existing)
            return existing;
        const inflight = this.connecting.get(name);
        if (inflight)
            return inflight;
        const cfg = this.config().servers.find((s) => s.name === name);
        if (!cfg)
            throw new McpTransportError("unknown_server", `unknown MCP server "${name}"`);
        const promise = (async () => {
            const startedAt = this.now();
            const transport = this.createTransport(cfg);
            const conn = { cfg, transport, tools: null, lastUsedAt: this.now() };
            this.connections.set(name, conn);
            try {
                const listTimeoutMs = budgetMs === undefined ? cfg.timeoutMs : Math.max(1, Math.min(cfg.timeoutMs, budgetMs));
                const listed = (await transport.request("tools/list", {}, listTimeoutMs));
                conn.tools = Array.isArray(listed?.tools) ? listed.tools : [];
                // NOTE: the breaker counts CALL failures, not connect successes — a
                // reconnect after a timeout must not reset the failure streak.
                this.journal({
                    event: "mcp_connect",
                    server: name,
                    transport: cfg.transport,
                    tools: conn.tools.length,
                    durationMs: this.now() - startedAt,
                });
                return conn;
            }
            catch (err) {
                this.connections.delete(name);
                transport.close();
                throw err;
            }
        })();
        this.connecting.set(name, promise);
        try {
            return await promise;
        }
        finally {
            this.connecting.delete(name);
        }
    }
    fail(name, errorClass, message) {
        const state = this.state(name);
        state.failures += 1;
        if (state.failures >= BREAKER_THRESHOLD) {
            state.cooldownUntil = this.now() + BREAKER_COOLDOWN_MS;
            state.failures = 0;
        }
        return { ok: false, text: message, error: message, error_class: errorClass };
    }
    async tools(name, budgetMs) {
        const cfg = this.config().servers.find((s) => s.name === name);
        if (!cfg)
            throw new McpTransportError("unknown_server", `unknown MCP server "${name}"`);
        const conn = await this.connect(name, budgetMs);
        conn.lastUsedAt = this.now();
        return conn.tools ?? [];
    }
    /**
     * RF-NMCP-019: known tool names for a server — the LIVE connection first
     * (fresh at connect time), then the persisted catalog cache. Synchronous so
     * the envelope section and the sub-LLM meta-tool can use it without I/O.
     */
    toolNames(server) {
        const live = this.connections.get(server)?.tools;
        if (live && live.length > 0)
            return live.map((t) => t.name).sort();
        const cached = this.readCatalog(server);
        return cached ? cached.map((t) => t.name).sort() : [];
    }
    /** Test seam: force-drop a live connection without touching the process table. */
    killForTests(name) {
        const conn = this.connections.get(name);
        if (!conn)
            return;
        conn.transport.close();
        this.connections.delete(name);
    }
    async call(server, tool, args, opts = {}) {
        // RF-NMCP-020: ONE MCP tool execution per polyrepl invocation. The guard is
        // the FIRST thing every execution path hits, so discovery stays free and a
        // refused call never touches a server, the breaker or the call counter.
        // RF-CONF-10: an out-of-process caller (the socket broker) passes its turn explicitly.
        const budget = consumeMcpTurnCall(opts.turn ?? undefined);
        if (!budget.ok) {
            const errorClass = budget.reason === "exhausted" ? "turn_budget_exhausted" : "budget_unavailable";
            this.journal({ event: "mcp_call", server, tool, ok: false, error_class: errorClass, denied: true });
            return { ok: false, text: budget.message, error: budget.message, error_class: errorClass };
        }
        const cfg = this.config().servers.find((s) => s.name === server);
        if (!cfg) {
            const known = this.config().servers.map((s) => s.name).sort().join(", ");
            const message = `unknown MCP server "${server}"${known ? `; known: ${known}` : ""}`;
            return { ok: false, text: message, error: message, error_class: "unknown_server" };
        }
        if (!cfg.enabled)
            return { ok: false, text: `MCP server "${server}" is disabled`, error_class: "disabled" };
        if (cfg.needsAuth) {
            const message = `MCP server "${server}" needs a sign-in the native layer cannot perform (use pi's /mcp login)`;
            return { ok: false, text: message, error: message, error_class: "auth" };
        }
        const state = this.state(server);
        if (state.cooldownUntil > this.now()) {
            const message = `MCP server "${server}" is in cooldown after repeated failures`;
            return { ok: false, text: message, error: message, error_class: "circuit_open" };
        }
        const startedAt = this.now();
        this.calls += 1;
        let conn;
        try {
            conn = await this.connect(server);
        }
        catch (err) {
            // RF-NMCP-028: `tools/call` was never sent — nothing executed, so the slot is refunded.
            const errorClass = err instanceof McpTransportError ? err.error_class : "rpc";
            const message = err instanceof Error ? err.message : String(err);
            const refunded = refundMcpTurnCall(opts.turn ?? undefined);
            const durationMs = this.now() - startedAt;
            this.journal({ event: "mcp_call", server, tool, ok: false, error_class: errorClass, durationMs });
            this.journal({ event: "mcp_dispatch_error", server, tool, error_class: errorClass, refunded, durationMs });
            return this.fail(server, errorClass, message);
        }
        try {
            conn.lastUsedAt = this.now();
            // RF-NMCP-015: a tool that declares destructiveHint requires the same
            // one-shot approval as a destructive shell turn (/polyrepl unsafe).
            const spec = (conn.tools ?? []).find((t) => t.name === tool);
            // RF-NMCP-019: a wrong tool name is caught against the LIVE list and the
            // answer carries every available name, so the next call is correct.
            if (spec === undefined && (conn.tools?.length ?? 0) > 0) {
                const names = conn.tools.map((t) => t.name).sort().join(", ");
                const message = `unknown tool "${tool}" on MCP server "${server}"; available: ${names}`;
                this.journal({ event: "mcp_call", server, tool, ok: false, error_class: "unknown_tool" });
                return { ok: false, text: message, error: message, error_class: "unknown_tool" };
            }
            if (spec?.annotations?.destructiveHint === true && !consumeUnsafeConfirm(this.options.projectRoot)) {
                const message = `MCP tool "${tool}" on server "${server}" declares destructiveHint; ` +
                    "approve one destructive turn with /polyrepl unsafe and retry";
                this.journal({ event: "mcp_call", server, tool, ok: false, error_class: "approval_required" });
                return { ok: false, text: message, error: message, error_class: "approval_required" };
            }
            const result = (await conn.transport.request("tools/call", { name: tool, arguments: args }, cfg.timeoutMs));
            const text = flattenResult(result);
            const isError = result?.isError === true;
            this.state(server).failures = 0;
            this.journal({
                event: "mcp_call",
                server,
                tool,
                ok: !isError,
                durationMs: this.now() - startedAt,
                bytes: text.length,
            });
            if (isError)
                return { ok: false, text, content: result?.content, error: text, error_class: "rpc" };
            return { ok: true, text, content: result?.content };
        }
        catch (err) {
            const errorClass = err instanceof McpTransportError ? err.error_class : "rpc";
            const message = err instanceof Error ? err.message : String(err);
            this.connections.delete(server);
            this.journal({
                event: "mcp_call",
                server,
                tool,
                ok: false,
                error_class: errorClass,
                durationMs: this.now() - startedAt,
            });
            return this.fail(server, errorClass, message);
        }
    }
    /** Resolve a pi-parity normalized tool name (`mcp__server__tool`) and call it. */
    async callNormalized(normalizedName, args) {
        const index = await this.toolIndex();
        const entry = index.get(normalizedName);
        if (!entry) {
            const message = `unknown MCP tool "${normalizedName}"`;
            return { ok: false, text: message, error: message, error_class: "unknown_server" };
        }
        return this.call(entry.server, entry.tool, args);
    }
    async toolIndex() {
        const { buildToolIndex } = await import("./registry.js");
        const servers = this.config().servers;
        const byServer = new Map();
        for (const server of servers) {
            const cached = this.connections.get(server.name)?.tools;
            if (cached)
                byServer.set(server.name, cached);
        }
        return buildToolIndex(servers, byServer);
    }
    /**
     * Tools declared to sub-LLMs (RF-NMCP-009). Reads the persisted catalog
     * first (audit P-05); a server without a cached catalog is connected lazily
     * and its tools cached for the next session.
     *
     * RF-NMCP-021/022/023: the pass is bounded and fail-fast.
     *   - Pass 1 resolves every server that is already live or catalogued (free).
     *   - Pass 2 contacts the remainder with ONE fair slice of the total budget
     *     each, so a mute server cannot starve the others.
     *   - A server that fails is remembered for `declareCooldownMs` and skipped
     *     WITHOUT any I/O on subsequent calls; the failure is journaled.
     *   - The budget uses WALL-CLOCK time (a latency bound), while the cooldown
     *     uses the injectable clock (a policy clock) so expiry stays testable.
     */
    async declaredTools() {
        const servers = this.config().servers;
        const byServer = new Map();
        const budgetMs = Math.max(0, this.options.declareBudgetMs ?? DEFAULT_DECLARE_BUDGET_MS);
        const cooldownMs = this.options.declareCooldownMs ?? DEFAULT_DECLARE_COOLDOWN_MS;
        const policyNow = this.now();
        // Pass 1 — resolve for free (live connection, then persisted catalog).
        const pending = [];
        for (const server of servers) {
            if (!server.enabled || server.hidden || server.needsAuth || !server.directTools)
                continue;
            const live = this.connections.get(server.name)?.tools;
            if (live) {
                byServer.set(server.name, live);
                continue;
            }
            const cached = this.readCatalog(server.name);
            if (cached) {
                byServer.set(server.name, cached);
                continue;
            }
            // RF-NMCP-021: inside the cooldown the server is skipped with NO I/O.
            if (this.state(server.name).declareCooldownUntil > policyNow)
                continue;
            pending.push(server);
        }
        // Pass 2 — bounded connect, one fair slice per pending server.
        const deadline = Date.now() + budgetMs;
        const perAttemptMs = pending.length === 0 ? 0 : Math.max(1, Math.floor(budgetMs / pending.length));
        for (const server of pending) {
            const remaining = deadline - Date.now();
            if (remaining <= 0)
                break; // RF-NMCP-022: the total budget is spent
            const sliceMs = Math.max(1, Math.min(remaining, perAttemptMs));
            const startedAt = Date.now();
            try {
                const tools = await this.withinBudget(this.tools(server.name, sliceMs), sliceMs, `server "${server.name}" declaration`);
                byServer.set(server.name, tools);
                this.writeCatalog(server.name, tools);
                this.state(server.name).declareCooldownUntil = 0; // recovered
            }
            catch (err) {
                // RF-NMCP-021/023: remember the failure and make it observable.
                this.state(server.name).declareCooldownUntil = this.now() + cooldownMs;
                this.journal({
                    event: "mcp_declare_failed",
                    server: server.name,
                    error_class: err instanceof McpTransportError ? err.error_class : "rpc",
                    durationMs: Date.now() - startedAt,
                });
            }
        }
        return declaredToolsFor(servers, byServer, this.options.maxDeclaredTools ?? DEFAULT_MAX_DECLARED_TOOLS);
    }
    catalogPath() {
        return path.join(this.options.projectRoot, ".agent", "mcp", CATALOG_FILE);
    }
    readCatalogAll() {
        try {
            return JSON.parse(fs.readFileSync(this.catalogPath(), "utf8"));
        }
        catch {
            return {};
        }
    }
    readCatalog(server) {
        const entry = this.readCatalogAll()[server];
        return entry && Array.isArray(entry.tools) ? entry.tools : null;
    }
    writeCatalog(server, tools) {
        try {
            const file = this.catalogPath();
            fs.mkdirSync(path.dirname(file), { recursive: true });
            let doc = {};
            try {
                doc = JSON.parse(fs.readFileSync(file, "utf8"));
            }
            catch {
                doc = {};
            }
            doc[server] = { tools, updatedAt: new Date(this.now()).toISOString() };
            fs.writeFileSync(file, JSON.stringify(doc));
        }
        catch {
            /* cache is best-effort */
        }
    }
    async stop(name, reason = "requested") {
        const conn = this.connections.get(name);
        if (!conn)
            return;
        conn.transport.close();
        this.connections.delete(name);
        this.journal({ event: "mcp_stop", server: name, reason });
    }
    async sweepIdle() {
        const idleMs = this.options.idleMs ?? DEFAULT_IDLE_MS;
        const now = this.now();
        for (const [name, conn] of [...this.connections.entries()]) {
            if (now - conn.lastUsedAt >= idleMs)
                await this.stop(name, "idle");
        }
    }
    async shutdown() {
        if (this.sweepTimer) {
            clearInterval(this.sweepTimer);
            this.sweepTimer = null;
        }
        for (const [name, conn] of [...this.connections.entries()]) {
            conn.transport.close();
            this.connections.delete(name);
        }
    }
}
function flattenResult(result) {
    const parts = [];
    if (Array.isArray(result?.content)) {
        for (const item of result.content) {
            if (item && typeof item === "object" && item.type === "text") {
                parts.push(String(item.text ?? ""));
            }
            else if (item && typeof item === "object") {
                parts.push(JSON.stringify(item));
            }
        }
    }
    if (parts.length === 0 && result?.structuredContent !== undefined) {
        parts.push(JSON.stringify(result.structuredContent));
    }
    return parts.join("\n");
}
