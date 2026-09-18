// src/repl/install-progress.ts — RF-1009 / RNF-1004: styled install progress for the footer status line.
//
// Research (pi docs/extensions.md §ui): `ctx.ui.setStatus(key, text)` is the FIRE-AND-FORGET footer status
// entry, live in TUI and RPC modes; `notify` is a toast and dialogs are TUI-only. The install therefore
// streams NDJSON from the child process and this PURE module turns events into one styled line — no I/O,
// no timers, no ANSI reset codes, so it is trivially testable and cheap to call on every chunk.
//
// Rendering choices: fixed-width block bar with eighth-block precision, monotone fill (a bar that jumps
// backwards reads as a bug), spinner instead of a fake percentage while the plan is unresolved, EMA-free
// rate-based ETA with a floor (a first-sample ETA is noise), and a redraw throttle so the footer cannot
// flicker. A plain ASCII fallback keeps the same facts for non-Unicode/RPC surfaces.
export interface InstallEvent {
  event: string;
  total?: number;
  missing?: number;
  pip?: string;
  status?: string;
  done?: number;
  action?: string;
  installed?: string[];
  failed?: string[];
  [key: string]: unknown;
}

export interface ProgressState {
  phase: "idle" | "resolving" | "installing" | "done";
  total: number;
  done: number;
  failed: number;
  deferred: number;
  current?: string;
  action?: string;
  startedAt: number;
  lastEventAt: number;
  counted: Set<string>;
}

const BLOCKS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
export const MIN_REDRAW_MS = 120;

export function createProgress(startedAt: number): ProgressState {
  return { phase: "idle", total: 0, done: 0, failed: 0, deferred: 0, startedAt, lastEventAt: startedAt,
           counted: new Set<string>() };
}

/** Tolerant NDJSON reader: a foreign or truncated line is ignored, never fatal. */
export function parseEventLine(line: string | undefined): InstallEvent | undefined {
  const text = String(line ?? "").trim();
  if (!text.startsWith("{")) return undefined;
  try {
    const parsed = JSON.parse(text) as InstallEvent;
    return parsed && typeof parsed.event === "string" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function spinnerFrame(now: number): string {
  return SPINNER[Math.floor(now / 100) % SPINNER.length]!;
}

/** Pure reducer: idempotent per package and monotone by construction. */
export function applyEvent(state: ProgressState, event: InstallEvent, now: number): ProgressState {
  const next: ProgressState = { ...state, counted: new Set(state.counted), lastEventAt: now };
  switch (event.event) {
    case "plan":
      next.total = Math.max(next.total, Number(event.total ?? 0));
      next.phase = "resolving";
      return next;
    case "package": {
      const pip = String(event.pip ?? "");
      const status = String(event.status ?? "");
      if (pip && status === "installing") {
        next.current = pip;            // the footer shows what is IN FLIGHT, not the last finished one
        next.phase = "installing";
      }
      const settled = status === "installed" || status === "failed" || status === "deferred";
      if (settled && pip && !next.counted.has(pip)) {
        next.counted.add(pip);
        const reported = Number(event.done);
        const incremented = Number.isFinite(reported) && reported > 0 ? reported : next.done + 1;
        next.done = Math.max(next.done, incremented);
        if (status === "failed") next.failed += 1;
        if (status === "deferred") next.deferred += 1;
      } else if (typeof event.done === "number") {
        next.done = Math.max(next.done, event.done);
      }
      return next;
    }
    case "done":
      next.phase = "done";
      next.action = String(event.action ?? "done");
      next.done = next.total > 0 ? next.total : next.done;
      return next;
    default:
      return state;
  }
}

function mmss(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Seconds left, from the observed rate; undefined until the first real sample. */
export function etaSeconds(state: ProgressState, now: number): number | undefined {
  if (state.phase === "done" || state.done <= 0 || state.total <= 0) return undefined;
  const elapsed = Math.max(0.001, (now - state.startedAt) / 1000);
  const rate = state.done / elapsed;
  if (rate <= 0) return undefined;
  return Math.max(0, (state.total - state.done) / rate);
}

function bar(state: ProgressState, width: number): string {
  const ratio = state.total > 0 ? Math.min(1, state.done / state.total) : 0;
  const exact = ratio * width;
  const full = Math.floor(exact);
  const partial = BLOCKS[Math.round((exact - full) * 8)] ?? "";
  return "█".repeat(full) + (partial && full < width ? partial : "") + "░".repeat(Math.max(0, width - full - (partial ? 1 : 0)));
}

/** One styled footer line: bar · percentage · counter · package · elapsed · ETA (+ failures). */
export function formatStatusBar(state: ProgressState, now: number, width = 20): string {
  if (state.phase === "idle" || (state.phase === "resolving" && state.done === 0 && state.total === 0)) {
    return `${spinnerFrame(now)} polyrepl libraries: resolving…`;
  }
  const pct = state.total > 0 ? Math.floor((state.done / state.total) * 100) : 0;
  const eta = etaSeconds(state, now);
  const parts = [`▕${bar(state, width)}▏`, `${pct}%`, `${state.done}/${state.total}`];
  if (state.current) parts.push(state.current);
  parts.push(mmss((now - state.startedAt) / 1000));
  if (eta !== undefined) parts.push(`ETA ${mmss(eta)}`);
  if (state.failed > 0) parts.push(`✖${state.failed}`);
  if (state.phase === "done") parts.push(state.action === "completed" ? "✔" : state.action ?? "done");
  return parts.join(" · ");
}

/** ASCII fallback for surfaces without Unicode/ANSI (RPC, print mode, logs). */
export function formatPlainLine(state: ProgressState, now: number): string {
  const pct = state.total > 0 ? Math.floor((state.done / state.total) * 100) : 0;
  const eta = etaSeconds(state, now);
  const tail = [state.current ?? "", `${Math.round((now - state.startedAt) / 1000)}s`];
  if (eta !== undefined) tail.push(`eta ${Math.round(eta)}s`);
  if (state.failed > 0) tail.push(`failed ${state.failed}`);
  return `polyrepl libraries: ${pct}% ${state.done}/${state.total} ${tail.join(" ")}`.trim();
}

/** Redraw throttle: the footer is refreshed at most every MIN_REDRAW_MS. */
export function shouldRedraw(lastDrawAt: number | undefined, now: number, minMs = MIN_REDRAW_MS): boolean {
  if (lastDrawAt === undefined) return true;
  return now - lastDrawAt >= minMs;
}
