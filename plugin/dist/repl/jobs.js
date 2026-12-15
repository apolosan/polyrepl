// src/repl/jobs.ts
//
// RF-3250..RF-3262, RNF-3250..RNF-3251 — the async job lane of PLAN_ASYNC_MODE §5.
//
// One process owns a turn while it is inside the synchronous window; when the
// window expires the live interpreter process becomes a JOB LANE and the host
// spawns a fresh session. Two things must therefore be true outside the host's
// control flow: the queue must stay bounded (maxJobs = 3, maxTests = 1, oldest
// NON-TEST evicted), and the outcome must survive the host (durable ledger under
// `.agent/jobs/<id>/`, written only through temp file + rename).
//
// Patterns consulted (design-patterns MCP, 2026-11-20):
//   * Queue-Based Load Leveling — bounded queue, admission-time eviction.
//   * State Machine — running → done|failed|killed|evicted, terminal immutable.
//   * Structured Concurrency — the group is the unit of ownership and teardown.
//   Alternatives rejected: Competing Consumers (asks for parallelism this lane
//   must NOT have), Secure Session Management (name match only), Device
//   Lifecycle (name match only).
//
// The module deliberately depends on NO interpreter/session type: the lane is a
// process group identity plus a ledger record, so the SessionPort seam (Phase 1)
// plugs in without this file importing it.
import * as fs from "node:fs";
import * as path from "node:path";
/** Shipped queue depth (plan §1: at most three jobs per project). */
export const DEFAULT_MAX_JOBS = 3;
/** Shipped test-lane depth (plan §1: exactly one test per queue). */
export const DEFAULT_MAX_TESTS = 1;
/** A job's whole budget may not exceed 30 minutes (plan §5.2). */
export const DEFAULT_MAX_JOB_TIMEOUT_MS = 1_800_000;
/** SIGTERM→SIGKILL window (plan §5.2: 2 s). */
export const DEFAULT_KILL_GRACE_MS = 2_000;
function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readProcStat(pid) {
    try {
        const raw = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
        const end = raw.lastIndexOf(")");
        if (end < 0)
            return null;
        return raw.slice(end + 2).trim().split(/\s+/);
    }
    catch {
        return null;
    }
}
/** Production signals: group kill plus `/proc` ownership evidence. */
export function defaultJobSignals() {
    return {
        signal(pid, sig) {
            process.kill(pid, sig);
        },
        isAlive(pid) {
            try {
                process.kill(pid, 0);
                return true;
            }
            catch {
                return false;
            }
        },
        startTime(pid) {
            const fields = readProcStat(pid);
            return fields ? (fields[19] ?? null) : null;
        },
        groupOf(pid) {
            const fields = readProcStat(pid);
            const group = fields ? Number(fields[2]) : Number.NaN;
            return Number.isInteger(group) && group > 0 ? group : null;
        },
    };
}
const ID_PATTERN = /^J(\d+)$/;
const SAFE_ID_PATTERN = /^[A-Za-z0-9_.-]+$/;
/**
 * RF-3262: merge a lane's dumped state into the parent, touching ONLY
 * `jobs[id]`, last-writer-wins per key. A job that is no longer running never
 * merges; prototype-polluting keys are dropped.
 */
export function mergeJobNamespace(parent, jobId, laneState, opts) {
    // RF-3274: a `done` lane merges only while its outcome is explicitly still unconsumed.
    const mergeable = opts.status === "running" || (opts.status === "done" && opts.acked === false);
    if (!mergeable) {
        return { state: parent, merged: false, reason: "not-running" };
    }
    const laneJobs = isPlainObject(laneState.jobs) ? laneState.jobs : null;
    const lane = laneJobs && isPlainObject(laneJobs[jobId]) ? laneJobs[jobId] : null;
    if (!lane)
        return { state: parent, merged: false, reason: "no-namespace" };
    const parentJobs = isPlainObject(parent.jobs) ? parent.jobs : {};
    const current = isPlainObject(parentJobs[jobId]) ? parentJobs[jobId] : {};
    const patch = {};
    for (const key of Object.keys(lane)) {
        if (key === "__proto__" || key === "constructor" || key === "prototype")
            continue;
        patch[key] = lane[key];
    }
    const nextJobs = { ...parentJobs, [jobId]: { ...current, ...patch } };
    return { state: { ...parent, jobs: nextJobs }, merged: true };
}
function shellQuote(value) {
    return `'${value.split("'").join(`'\\''`)}'`;
}
function validateHandoff(opts, language) {
    if (!opts || typeof opts.jobId !== "string" || !SAFE_ID_PATTERN.test(opts.jobId)) {
        throw new Error(`jobId must match ${SAFE_ID_PATTERN} (got ${JSON.stringify(opts?.jobId)})`);
    }
    if (typeof opts.ledgerDir !== "string" || opts.ledgerDir.trim() === "") {
        throw new Error("ledgerDir must be a non-empty absolute directory");
    }
    if (!/^[a-z]+$/.test(language))
        throw new Error(`invalid language selector: ${JSON.stringify(language)}`);
}
/**
 * RF-3261: the program a promoted lane appends after its turn so the lane itself
 * records the terminal outcome. Reads the turn rc from the language's own
 * convention (`__polyrepl_rc` / `globalThis.__POLYREPL_TURN_RC`) and writes
 * `status.json` (and, for JS, `state.json` limited to `jobs[id]`) atomically.
 */
export function buildJobHandoff(language, opts) {
    validateHandoff(opts, language);
    const languageId = language.toLowerCase();
    if (languageId === "shell" || languageId === "bash" || languageId === "sh") {
        return buildShellHandoff(opts);
    }
    if (languageId === "js" || languageId === "javascript") {
        return buildJsHandoff(opts);
    }
    throw new Error(`unsupported handoff language: ${language}`);
}
function buildShellHandoff(opts) {
    const jobDir = path.join(opts.ledgerDir, opts.jobId);
    return [
        `__polyrepl_job_id=${shellQuote(opts.jobId)}`,
        `__polyrepl_job_dir=${shellQuote(jobDir)}`,
        `mkdir -p "$__polyrepl_job_dir" 2>/dev/null || true`,
        `__polyrepl_job_rc=\${__polyrepl_rc:-0}`,
        `case "$__polyrepl_job_rc" in ''|*[!0-9-]*) __polyrepl_job_rc=1 ;; esac`,
        `__polyrepl_job_tmp="$__polyrepl_job_dir/status.json.$$.tmp"`,
        `printf '{"id":"%s","exitCode":%s,"finishedAt":"%s"}\\n' "$__polyrepl_job_id" "$__polyrepl_job_rc" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$__polyrepl_job_tmp"`,
        `mv "$__polyrepl_job_tmp" "$__polyrepl_job_dir/status.json"`,
    ].join("\n");
}
function buildJsHandoff(opts) {
    const jobDir = JSON.stringify(path.join(opts.ledgerDir, opts.jobId));
    const jobId = JSON.stringify(opts.jobId);
    // One physical line (RF-01 house style): block structure only, no comments.
    return (`(function () {` +
        ` const fs = require("node:fs");` +
        ` const dir = ${jobDir};` +
        ` const id = ${jobId};` +
        ` fs.mkdirSync(dir, { recursive: true });` +
        ` const rawRc = Number(globalThis.__POLYREPL_TURN_RC);` +
        ` const rc = Number.isFinite(rawRc) ? Math.trunc(rawRc) : (Number.isInteger(process.exitCode) ? process.exitCode : 0);` +
        ` const statusTmp = dir + "/status.json." + process.pid + ".tmp";` +
        ` fs.writeFileSync(statusTmp, JSON.stringify({ id: id, exitCode: rc, finishedAt: new Date().toISOString() }) + "\\n", { mode: 0o600 });` +
        ` fs.renameSync(statusTmp, dir + "/status.json");` +
        ` const state = globalThis.AGENT_STATE;` +
        ` const lane = state && typeof state === "object" && state.jobs && typeof state.jobs === "object" ? state.jobs[id] : undefined;` +
        ` if (lane && typeof lane === "object") {` +
        ` const stateTmp = dir + "/state.json." + process.pid + ".tmp";` +
        ` fs.writeFileSync(stateTmp, JSON.stringify({ jobs: { [id]: lane } }, null, 2) + "\\n", { mode: 0o600 });` +
        ` fs.renameSync(stateTmp, dir + "/state.json");` +
        ` }` +
        ` })();`);
}
// ---------------------------------------------------------------------------
// JobManager
// ---------------------------------------------------------------------------
export class JobManager {
    ledgerDir;
    maxJobs;
    maxTests;
    maxJobTimeoutMs;
    killGraceMs;
    now;
    signals;
    sleep;
    logger;
    records = new Map();
    nextIdNumber = 1;
    chain = Promise.resolve();
    tmpCounter = 0;
    constructor(opts) {
        this.ledgerDir = opts.ledgerDir ?? path.join(opts.root, ".agent", "jobs");
        this.maxJobs = Math.max(1, Math.trunc(opts.maxJobs ?? DEFAULT_MAX_JOBS));
        this.maxTests = Math.max(1, Math.trunc(opts.maxTests ?? DEFAULT_MAX_TESTS));
        this.maxJobTimeoutMs = Math.max(1, Math.trunc(opts.maxJobTimeoutMs ?? DEFAULT_MAX_JOB_TIMEOUT_MS));
        this.killGraceMs = Math.max(0, Math.trunc(opts.killGraceMs ?? DEFAULT_KILL_GRACE_MS));
        this.now = opts.now ?? Date.now;
        this.signals = opts.signals ?? defaultJobSignals();
        this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
        this.logger = opts.logger ?? { warn: (message) => console.warn(message) };
        this.loadLedger();
    }
    // -- reads ---------------------------------------------------------------
    get(id) {
        const record = this.records.get(id);
        return record ? { ...record } : null;
    }
    list() {
        return [...this.records.values()]
            .map((record) => ({ ...record }))
            .sort((a, b) => (a.createdAt === b.createdAt ? a.id.localeCompare(b.id, "en", { numeric: true }) : a.createdAt < b.createdAt ? -1 : 1));
    }
    running() {
        return this.list().filter((record) => record.status === "running");
    }
    ledgerPath(id) {
        return path.join(this.ledgerDir, id);
    }
    // -- admission -----------------------------------------------------------
    async admit(req) {
        return this.locked(async () => {
            const nowMs = this.now();
            await this.reapExpiredLocked(nowMs);
            if (req.kind === "test") {
                const runningTest = this.running().find((record) => record.kind === "test") ?? null;
                if (runningTest) {
                    const sameCommand = typeof req.command === "string" &&
                        typeof req.revision === "string" &&
                        runningTest.command === req.command &&
                        runningTest.revision === req.revision;
                    if (sameCommand) {
                        return { accepted: true, job: runningTest, deduped: true, evicted: [] };
                    }
                    return { accepted: false, reason: "test-slot-busy", running: runningTest };
                }
            }
            const evicted = [];
            while (this.running().length >= this.maxJobs) {
                const victim = this.oldestNonTest();
                if (!victim) {
                    return { accepted: false, reason: "queue-full", running: null };
                }
                evicted.push(await this.terminateLocked(victim, { status: "evicted", reason: "evicted", mergeState: "discarded" }));
            }
            const timeoutMs = this.clampTimeout(req.timeoutMs);
            const id = this.allocateId();
            const startTime = req.process ? (req.process.startTime ?? this.signals.startTime?.(req.process.pid) ?? null) : null;
            const record = {
                id,
                kind: req.kind,
                status: "running",
                seq: 1,
                createdAt: new Date(nowMs).toISOString(),
                deadlineAt: new Date(nowMs + timeoutMs).toISOString(),
                timeoutMs,
                finishedAt: null,
                exitCode: null,
                reason: null,
                pid: req.process?.pid ?? null,
                pgid: req.process?.pgid ?? (req.process ? req.process.pid : null),
                pidStartTime: startTime,
                mergeState: "pending",
                outputBytes: 0,
                command: typeof req.command === "string" ? req.command : null,
                revision: typeof req.revision === "string" ? req.revision : null,
                acked: false,
                notified: false,
            };
            this.records.set(id, record);
            this.writeMeta(record);
            return { accepted: true, job: { ...record }, deduped: false, evicted };
        });
    }
    async attachProcess(id, proc) {
        return this.locked(() => {
            const record = this.records.get(id);
            if (!record || record.status !== "running")
                return null;
            const next = {
                ...record,
                pid: proc.pid,
                pgid: proc.pgid ?? proc.pid,
                pidStartTime: proc.startTime ?? this.signals.startTime?.(proc.pid) ?? null,
                seq: record.seq + 1,
            };
            this.records.set(id, next);
            this.writeMeta(next);
            return { ...next };
        });
    }
    // -- transitions ---------------------------------------------------------
    async complete(id, opts = {}) {
        return this.locked(() => {
            const record = this.records.get(id);
            if (!record || record.status !== "running")
                return { applied: false, job: record ? { ...record } : null };
            if (typeof opts.output === "string" && opts.output !== "")
                this.appendOutputBytes(id, opts.output);
            const exitCode = Number.isInteger(opts.exitCode) ? opts.exitCode : 0;
            const next = this.transition(id, {
                status: exitCode === 0 ? "done" : "failed",
                reason: exitCode === 0 ? "completed" : "exit",
                exitCode,
            });
            return { applied: true, job: next };
        });
    }
    async fail(id, opts) {
        return this.locked(() => {
            const record = this.records.get(id);
            if (!record || record.status !== "running")
                return { applied: false, job: record ? { ...record } : null };
            if (opts.message)
                this.appendOutputBytes(id, opts.message.endsWith("\n") ? opts.message : `${opts.message}\n`);
            const next = this.transition(id, {
                status: "failed",
                reason: "exit",
                exitCode: Number.isInteger(opts.exitCode) ? opts.exitCode : null,
            });
            return { applied: true, job: next };
        });
    }
    async appendOutput(id, chunk) {
        return this.locked(() => {
            const record = this.records.get(id);
            if (!record || record.status !== "running")
                return { applied: false, job: record ? { ...record } : null };
            this.appendOutputBytes(id, chunk);
            const next = this.transition(id, { status: "running", keepReason: true });
            return { applied: true, job: next };
        });
    }
    async kill(id, reason = "shutdown") {
        return this.locked(async () => {
            const record = this.records.get(id);
            if (!record || record.status !== "running")
                return { applied: false, job: record ? { ...record } : null };
            const status = reason === "evicted" ? "evicted" : "killed";
            const next = await this.terminateLocked(record, { status, reason, mergeState: "discarded" });
            return { applied: true, job: next };
        });
    }
    async markMerged(id) {
        return this.locked(() => {
            const record = this.records.get(id);
            if (!record)
                return null;
            const next = { ...record, mergeState: "merged", seq: record.seq + 1 };
            this.records.set(id, next);
            this.writeMeta(next);
            return { ...next };
        });
    }
    /** RF-3271: mark a job as acked — idempotent, only for terminal jobs. */
    async ack(id) {
        return this.locked(() => {
            const record = this.records.get(id);
            if (!record)
                return null;
            if (record.status === "running")
                return null;
            if (record.acked)
                return { ...record };
            const next = { ...record, acked: true, seq: record.seq + 1 };
            this.records.set(id, next);
            this.writeMeta(next);
            return { ...next };
        });
    }
    /** RF-ASYNC-08: persist `notified` once for a terminal job; null when not applicable or already set. */
    async markNotified(id) {
        return this.locked(() => {
            const record = this.records.get(id);
            if (!record || record.status === "running" || record.notified)
                return null;
            const next = { ...record, notified: true, seq: record.seq + 1 };
            this.records.set(id, next);
            this.writeMeta(next);
            return { ...next };
        });
    }
    /** RF-3272: return the record plus accumulated out.log content. */
    async output(id) {
        return this.locked(() => {
            const record = this.records.get(id);
            if (!record)
                return null;
            const logPath = path.join(this.ledgerPath(id), "out.log");
            let output = "";
            try {
                output = fs.readFileSync(logPath, "utf8");
            }
            catch { /* no log yet */ }
            return { record: { ...record }, output };
        });
    }
    /** RF-3273: wait until the job reaches a terminal state. */
    async wait(id) {
        const record = this.records.get(id);
        if (!record)
            throw new Error("unknown job " + id);
        if (record.status !== "running")
            return { ...record };
        return new Promise((resolve, reject) => {
            const check = () => {
                const r = this.records.get(id);
                if (!r)
                    return reject(new Error("unknown job " + id));
                if (r.status !== "running")
                    return resolve({ ...r });
                // setImmediate here spun a core for the whole job budget (up to 30 min).
                setTimeout(check, 25);
            };
            check();
        });
    }
    async sweepExpired() {
        return this.locked(() => this.reapExpiredLocked(this.now()));
    }
    /**
     * RF-3260 / RNF-3251: teardown of EVERY running job inside one grace window.
     * Groups are signalled together, one grace wait, then survivors get SIGKILL.
     */
    async dispose() {
        await this.locked(async () => {
            const running = this.running();
            if (running.length === 0)
                return;
            const targets = running.filter((record) => this.ownsProcess(record));
            for (const record of targets)
                this.trySignal(this.groupTarget(record), "SIGTERM");
            if (targets.length > 0 && this.killGraceMs > 0)
                await this.sleep(this.killGraceMs);
            for (const record of targets) {
                if (record.pid !== null && this.signals.isAlive(record.pid))
                    this.trySignal(this.groupTarget(record), "SIGKILL");
            }
            for (const record of running) {
                this.transition(record.id, { status: "killed", reason: "shutdown", mergeState: "discarded" });
            }
        });
    }
    /** Exit-handler path: no event loop, no awaits — SIGKILL then rewrite meta. */
    sweepOnExitSync() {
        for (const record of this.running()) {
            if (this.ownsProcess(record))
                this.trySignal(this.groupTarget(record), "SIGKILL");
            const finishedAt = new Date(this.now()).toISOString();
            const next = {
                ...record,
                status: "killed",
                reason: "shutdown",
                mergeState: "discarded",
                finishedAt,
                seq: record.seq + 1,
            };
            this.records.set(record.id, next);
            try {
                this.writeMeta(next);
            }
            catch {
                /* an exit sweep must never throw */
            }
        }
    }
    // -- internals -----------------------------------------------------------
    locked(fn) {
        const run = this.chain.then(fn, fn);
        this.chain = run.then(() => undefined, () => undefined);
        return run;
    }
    clampTimeout(requested) {
        if (typeof requested !== "number" || !Number.isFinite(requested) || requested <= 0) {
            return this.maxJobTimeoutMs;
        }
        return Math.min(Math.trunc(requested), this.maxJobTimeoutMs);
    }
    allocateId() {
        const id = `J${this.nextIdNumber}`;
        this.nextIdNumber += 1;
        return id;
    }
    oldestNonTest() {
        const tasks = this.running().filter((record) => record.kind !== "test");
        return tasks.length > 0 ? (tasks[0] ?? null) : null;
    }
    groupTarget(record) {
        return -(record.pgid ?? record.pid ?? 0);
    }
    trySignal(pid, sig) {
        if (!Number.isFinite(pid) || pid === 0)
            return;
        try {
            this.signals.signal(pid, sig);
        }
        catch {
            /* the group is already gone; that is the desired end state */
        }
    }
    /** RF-3259: never signal a process whose identity stopped matching the record. */
    ownsProcess(record) {
        if (record.pid === null)
            return false;
        if (!this.signals.isAlive(record.pid))
            return false;
        const liveStart = this.signals.startTime?.(record.pid) ?? null;
        if (record.pidStartTime !== null && liveStart !== null && liveStart !== record.pidStartTime)
            return false;
        const liveGroup = this.signals.groupOf?.(record.pid) ?? null;
        if (record.pgid !== null && liveGroup !== null && liveGroup !== record.pgid)
            return false;
        return true;
    }
    async terminateLocked(record, phase) {
        if (this.ownsProcess(record)) {
            this.trySignal(this.groupTarget(record), "SIGTERM");
            if (this.killGraceMs > 0)
                await this.sleep(this.killGraceMs);
            if (record.pid !== null && this.signals.isAlive(record.pid)) {
                this.trySignal(this.groupTarget(record), "SIGKILL");
            }
        }
        return this.transition(record.id, { ...phase });
    }
    async reapExpiredLocked(nowMs) {
        const expired = this.running().filter((record) => Date.parse(record.deadlineAt) <= nowMs);
        const killed = [];
        for (const record of expired) {
            killed.push(await this.terminateLocked(record, { status: "killed", reason: "ttl", mergeState: "discarded" }));
        }
        return killed;
    }
    appendOutputBytes(id, chunk) {
        const record = this.records.get(id);
        if (!record)
            return;
        const dir = this.ledgerPath(id);
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, "out.log"), chunk, { encoding: "utf8" });
        const next = { ...record, outputBytes: record.outputBytes + Buffer.byteLength(chunk, "utf8") };
        this.records.set(id, next);
        this.writeMeta(next);
    }
    /**
     * Applies one terminal (or keep-alive) phase to a record and persists it.
     * Every accepted transition advances `seq` by exactly one (RF-3256).
     */
    transition(id, phase) {
        const record = this.records.get(id);
        if (!record)
            throw new Error(`unknown job ${id}`);
        const finished = phase.status === "running" ? record.finishedAt : new Date(this.now()).toISOString();
        const next = {
            ...record,
            status: phase.status,
            seq: record.seq + 1,
            finishedAt: finished,
            reason: phase.keepReason ? record.reason : (phase.reason ?? record.reason),
            exitCode: phase.exitCode ?? record.exitCode,
            mergeState: phase.mergeState ?? record.mergeState,
        };
        this.records.set(id, next);
        this.writeMeta(next);
        if (next.mergeState === "discarded")
            this.discardDump(id);
        return { ...next };
    }
    discardDump(id) {
        try {
            fs.rmSync(path.join(this.ledgerPath(id), "state.json"), { force: true });
        }
        catch {
            /* a dump we cannot remove must not fail the transition */
        }
    }
    /** RF-3256: temp file + rename; a reader never sees a half-written record. */
    writeMeta(record) {
        const dir = this.ledgerPath(record.id);
        fs.mkdirSync(dir, { recursive: true });
        this.tmpCounter += 1;
        const tmp = path.join(dir, `meta.json.${process.pid}.${this.tmpCounter}.tmp`);
        fs.writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
        fs.renameSync(tmp, path.join(dir, "meta.json"));
    }
    loadLedger() {
        let entries;
        try {
            entries = fs.readdirSync(this.ledgerDir);
        }
        catch {
            return;
        }
        let maxId = 0;
        for (const entry of entries) {
            const match = ID_PATTERN.exec(entry);
            if (!match)
                continue;
            const dir = path.join(this.ledgerDir, entry);
            let record;
            try {
                const parsed = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
                if (!isPlainObject(parsed) || parsed.id !== entry || typeof parsed.status !== "string")
                    throw new Error("malformed record");
                record = parsed;
            }
            catch (err) {
                this.logger.warn(`polyrepl: skipping unreadable job record ${entry}: ${err.message}`);
                continue;
            }
            maxId = Math.max(maxId, Number(match[1]));
            record.acked = record.acked ?? false;
            record.notified = record.notified ?? false;
            this.records.set(entry, record);
        }
        this.nextIdNumber = maxId + 1;
        this.reconcile();
    }
    /** RF-3258: a running record whose process is gone is never left running. */
    reconcile() {
        for (const record of [...this.records.values()]) {
            if (record.status !== "running")
                continue;
            if (record.pid === null)
                continue;
            const lost = !this.signals.isAlive(record.pid) || !this.ownsProcess(record);
            if (!lost)
                continue;
            const next = {
                ...record,
                status: "killed",
                reason: "orphan",
                mergeState: "discarded",
                finishedAt: new Date(this.now()).toISOString(),
                seq: record.seq + 1,
                acked: record.acked ?? false,
                notified: record.notified ?? false,
            };
            this.records.set(record.id, next);
            try {
                this.writeMeta(next);
            }
            catch (err) {
                this.logger.warn(`polyrepl: could not rewrite orphaned job ${record.id}: ${err.message}`);
            }
            this.discardDump(record.id);
        }
    }
}
