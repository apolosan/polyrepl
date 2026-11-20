// src/repl/async-mode.ts
//
// RF-ASYNC-01..RF-ASYNC-09 — PLAN_ASYNC_MODE Phase 4: the host wiring that turns the
// job-lane library (jobs.ts) into a live feature behind `/polyrepl async on|off`.
//
//   * raceSyncWindow — a turn still running after 20 s is promoted to a job; the
//     caller releases the per-project session mutex and answers with the job id.
//   * isTurnPromoted — AsyncLocalStorage flag the promoted turn's own code reads
//     (ReplSession.persistSnapshot refuses to dump so a late job never overwrites
//     newer AGENT_STATE written by the turns that ran after it).
//   * drainJobRequests — executes the kill / test.run requests the REPL helpers
//     wrote (the helpers never write meta.json: JobManager stays the only writer).
//   * queueView / pushFinishedJobs — the [QUEUE] body and the best-effort push.
//
// Patterns (design-patterns MCP, recorded 2026-11-20): Active Object (the job lane
// owns the in-flight promise), Command (request files), Observer (push). Rejected:
// a mid-turn host-call channel for helper mutations — it exists only for JS/Python
// and would need six bridge changes for the same effect.
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { t } from "../i18n/index.js";
import { JobManager, type JobRecord } from "./jobs.js";
import { ASYNC_MODE_KEY, readStateFile, writeStatePatch } from "./state-file.js";

export { ASYNC_MODE_KEY };
/** RF-ASYNC-02: wall-clock synchronous window per turn (plan §1). */
export const SYNC_WINDOW_MS = 20_000;

const JOB_ID = /^J[0-9]+$/;

export function recallAsyncMode(projectRoot?: string): boolean {
  try {
    return readStateFile(projectRoot).state[ASYNC_MODE_KEY] === true;
  } catch {
    return false;
  }
}

export function rememberAsyncMode(on: boolean, projectRoot?: string): void {
  writeStatePatch(projectRoot, { [ASYNC_MODE_KEY]: on }, `async mode "${on}"`);
}

export type AsyncToggle = { kind: "none" } | { kind: "async"; state: "on" | "off" | "status" | "invalid" };

export function parseAsyncToggle(raw: string | undefined): AsyncToggle {
  const tokens = (raw ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens[0] !== "async") return { kind: "none" };
  if (tokens.length === 1) return { kind: "async", state: "status" };
  if (tokens.length === 2 && (tokens[1] === "on" || tokens[1] === "off")) return { kind: "async", state: tokens[1] };
  return { kind: "async", state: "invalid" };
}

// ---------------------------------------------------------------------------
// One JobManager per project root (the ledger has exactly one writer).
// ---------------------------------------------------------------------------

const managers = new Map<string, JobManager>();
let exitHookInstalled = false;

export function jobManagerFor(projectRoot: string): JobManager {
  let manager = managers.get(projectRoot);
  if (!manager) {
    manager = new JobManager({ root: projectRoot });
    managers.set(projectRoot, manager);
    if (!exitHookInstalled) {
      exitHookInstalled = true;
      // Plan §8 (orphans): no job process outlives the host.
      process.on("exit", () => { for (const m of managers.values()) m.sweepOnExitSync(); });
    }
  }
  return manager;
}

export async function resetJobManagersForTests(): Promise<void> {
  for (const m of managers.values()) await m.dispose();
  managers.clear();
}

// ---------------------------------------------------------------------------
// Synchronous window
// ---------------------------------------------------------------------------

type PromotionHook = () => void | (() => void);

interface PromotionContext {
  promoted: boolean;
  hooks: PromotionHook[];
  cleanups: Array<() => void>;
}

const promotion = new AsyncLocalStorage<PromotionContext>();

/** RF-ASYNC-04: true only inside a turn that crossed its window. */
export function isTurnPromoted(): boolean {
  return promotion.getStore()?.promoted === true;
}

/**
 * RF-ASYNC-12: a backend holding a per-root singleton session registers here to
 * detach it at promotion, so the next turn spawns a fresh one instead of queueing
 * behind the job. A returned function runs once the promoted turn settles (e.g. to
 * kill the detached session). Outside a window context this is a no-op.
 */
export function onTurnPromoted(hook: PromotionHook): void {
  const ctx = promotion.getStore();
  if (!ctx) return;
  if (ctx.promoted) runHook(ctx, hook);
  else ctx.hooks.push(hook);
}

function runHook(ctx: PromotionContext, hook: PromotionHook): void {
  try {
    const cleanup = hook();
    if (typeof cleanup === "function") ctx.cleanups.push(cleanup);
  } catch (err) {
    console.warn("polyrepl: promotion hook failed", err);
  }
}

interface TurnLike {
  content?: ReadonlyArray<{ type?: string; text?: string }>;
  details?: Record<string, unknown>;
}

export type WindowOutcome<R> = { promoted: false; value: R } | { promoted: true; job: JobRecord };

function turnText(value: TurnLike): string {
  return (value.content ?? []).map((c) => c.text ?? "").join("\n");
}

/**
 * RF-ASYNC-02/03: run the turn; if it is still running after `windowMs`, admit it as
 * a task job and keep its promise as the job lane. The promise is never dropped: its
 * result (or error) becomes the job's out.log and terminal state.
 */
export async function raceSyncWindow<R extends TurnLike>(
  jm: JobManager,
  run: () => Promise<R>,
  opts: { windowMs?: number; timeoutMs?: number } = {},
): Promise<WindowOutcome<R>> {
  const ctx: PromotionContext = { promoted: false, hooks: [], cleanups: [] };
  const turn = promotion.run(ctx, run);
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<"expired">((resolve) => {
    timer = setTimeout(() => resolve("expired"), opts.windowMs ?? SYNC_WINDOW_MS);
  });
  let first: R | "expired";
  try {
    first = await Promise.race([turn, expired]);
  } finally {
    clearTimeout(timer);
  }
  if (first !== "expired") return { promoted: false, value: first };

  const admitted = await jm.admit({ kind: "task", ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}) });
  if (!admitted.accepted) return { promoted: false, value: await turn };
  ctx.promoted = true;
  for (const hook of ctx.hooks.splice(0)) runHook(ctx, hook);
  const id = admitted.job.id;
  const settle = () => {
    for (const cleanup of ctx.cleanups.splice(0)) {
      try { cleanup(); } catch (err) { console.warn("polyrepl: promotion cleanup failed", err); }
    }
  };
  turn.finally(settle).catch(() => { /* outcome handled below */ });
  turn.then(
    (value) => jm.complete(id, { exitCode: value.details?.ok === false ? 1 : 0, output: `${turnText(value)}\n` }),
    (err: unknown) => jm.fail(id, { message: err instanceof Error ? err.message : String(err), exitCode: 1 }),
  ).then(() => pushSoon(jm), (err: unknown) => console.warn(`polyrepl: job ${id} ledger update failed`, err));
  return { promoted: true, job: admitted.job };
}

// ---------------------------------------------------------------------------
// Helper requests (written by src/{js,shell,...}/helpers jobs/test packs)
// ---------------------------------------------------------------------------

function startTestProcess(jm: JobManager, projectRoot: string, id: string, command: string): void {
  const fd = fs.openSync(path.join(jm.ledgerPath(id), "out.log"), "a", 0o600);
  try {
    const child = spawn("sh", ["-c", command], { cwd: projectRoot, detached: true, stdio: ["ignore", fd, fd] });
    child.on("error", (err) => { void jm.fail(id, { message: `test.run spawn failed: ${err.message}` }); });
    child.on("exit", (code) => { void jm.complete(id, { exitCode: code ?? 1 }).then(() => pushSoon(jm)); });
    child.unref();
    if (child.pid !== undefined) void jm.attachProcess(id, { pid: child.pid, pgid: child.pid });
  } finally {
    fs.closeSync(fd);
  }
}

async function applyRequest(jm: JobManager, projectRoot: string, name: string, raw: string): Promise<string> {
  let req: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
    req = parsed as Record<string, unknown>;
  } catch {
    return t("queue.note.ignored", { name, reason: "malformed JSON" });
  }
  if (req.op === "kill") {
    if (typeof req.id !== "string" || !JOB_ID.test(req.id)) return t("queue.note.ignored", { name, reason: "invalid job id" });
    const res = await jm.kill(req.id);
    return res.applied ? t("queue.note.killed", { id: req.id }) : t("queue.note.not_running", { id: req.id });
  }
  if (req.op === "test") {
    const revision = req.revision === undefined || req.revision === null ? null : req.revision;
    if (typeof req.command !== "string" || req.command.trim() === "" || (revision !== null && typeof revision !== "string")) {
      return t("queue.note.ignored", { name, reason: "invalid test.run arguments" });
    }
    const res = await jm.admit({ kind: "test", command: req.command, revision });
    if (!res.accepted) return t("queue.note.test_refused", { id: res.running?.id ?? "?" });
    if (res.deduped) return t("queue.note.test_joined", { id: res.job.id });
    startTestProcess(jm, projectRoot, res.job.id, req.command);
    return t("queue.note.test_started", { id: res.job.id });
  }
  return t("queue.note.ignored", { name, reason: "unknown op" });
}

/** RF-ASYNC-06: apply and delete every complete request file; returns one note per request. */
export async function drainJobRequests(jm: JobManager, projectRoot: string): Promise<string[]> {
  const dir = jm.ledgerPath("requests");
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".json") && !n.startsWith(".")).sort();
  } catch {
    return [];
  }
  const notes: string[] = [];
  for (const name of names) {
    const file = path.join(dir, name);
    let raw: string;
    try {
      raw = fs.readFileSync(file, "utf8");
      fs.unlinkSync(file);
    } catch {
      continue; // another drain took it
    }
    notes.push(await applyRequest(jm, projectRoot, name, raw));
  }
  return notes;
}

// ---------------------------------------------------------------------------
// [QUEUE] view and push
// ---------------------------------------------------------------------------

export interface QueueView {
  running: string[];
  test: string | null;
  completed: Array<{ id: string; status: string; acked: boolean }>;
}

/** RF-ASYNC-07: ledger snapshot for [QUEUE]; folds helper ack sentinels into the ledger first. */
export async function queueView(jm: JobManager): Promise<QueueView> {
  for (const r of jm.list()) {
    if (r.status !== "running" && !r.acked && fs.existsSync(path.join(jm.ledgerPath(r.id), "acked"))) await jm.ack(r.id);
  }
  const all = jm.list();
  const running = all.filter((r) => r.status === "running");
  return {
    running: running.map((r) => r.id),
    test: running.find((r) => r.kind === "test")?.id ?? null,
    completed: all.filter((r) => r.status !== "running" && !r.acked).map((r) => ({ id: r.id, status: r.status, acked: false })),
  };
}

export interface JobPushHost {
  sendMessage(
    message: { customType: string; content: string; display: boolean },
    options: { deliverAs: "followUp" | "nextTurn"; triggerTurn: boolean },
  ): unknown;
  /** null = unknown (no tool context seen yet): treated as pending, so no push. */
  hasPendingMessages(): boolean | null;
}

let pushHost: JobPushHost | null = null;

/** RF-ASYNC-08: wired once by the extension entry; null disables the push. */
export function setJobPushHost(host: JobPushHost | null): void {
  pushHost = host;
}

let pendingProbe: (() => boolean) | null = null;

/** The tool context's hasPendingMessages, refreshed on every polyrepl turn. */
export function notePendingProbe(probe: unknown): void {
  if (typeof probe === "function") pendingProbe = probe as () => boolean;
}

/** Push host backed by pi's ExtensionAPI.sendMessage and the last seen tool context. */
export function piJobPushHost(pi: { sendMessage: (message: never, options: never) => unknown }): JobPushHost {
  return {
    sendMessage: (message, options) => pi.sendMessage(message as never, options as never),
    hasPendingMessages: () => (pendingProbe ? pendingProbe() : null),
  };
}

function pushSoon(jm: JobManager): void {
  const host = pushHost;
  if (host) pushFinishedJobs(jm, host).catch((err: unknown) => console.warn("polyrepl: job push failed", err));
}

/**
 * RF-ASYNC-08: at most one push per finished job (`notified` is persisted BEFORE the
 * send); tests wake the agent (followUp + triggerTurn), tasks ride the next turn. The
 * ledger stays the source of truth, so a lost push only costs latency.
 */
export async function pushFinishedJobs(jm: JobManager, host: JobPushHost): Promise<void> {
  const due = jm.list().filter((r) => r.status !== "running" && !r.notified && !r.acked);
  if (due.length === 0 || host.hasPendingMessages() !== false) return;
  for (const r of due) {
    if (!(await jm.markNotified(r.id))) continue;
    const isTest = r.kind === "test";
    try {
      await host.sendMessage(
        { customType: "polyrepl-job", content: t("queue.push", { id: r.id, kind: r.kind, status: r.status }), display: true },
        { deliverAs: isTest ? "followUp" : "nextTurn", triggerTurn: isTest },
      );
    } catch (err) {
      console.warn(`polyrepl: push for job ${r.id} failed (ledger unaffected)`, err);
    }
  }
}
