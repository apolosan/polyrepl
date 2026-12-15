const BLOCKS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const MIN_REDRAW_MS = 120;
export function createProgress(startedAt) {
    return { phase: "idle", total: 0, done: 0, failed: 0, deferred: 0, startedAt, lastEventAt: startedAt,
        counted: new Set() };
}
/** Tolerant NDJSON reader: a foreign or truncated line is ignored, never fatal. */
export function parseEventLine(line) {
    const text = String(line ?? "").trim();
    if (!text.startsWith("{"))
        return undefined;
    try {
        const parsed = JSON.parse(text);
        return parsed && typeof parsed.event === "string" ? parsed : undefined;
    }
    catch {
        return undefined;
    }
}
export function spinnerFrame(now) {
    return SPINNER[Math.floor(now / 100) % SPINNER.length];
}
/** Pure reducer: idempotent per package and monotone by construction. */
export function applyEvent(state, event, now) {
    const next = { ...state, counted: new Set(state.counted), lastEventAt: now };
    switch (event.event) {
        case "plan":
            next.total = Math.max(next.total, Number(event.total ?? 0));
            next.phase = "resolving";
            return next;
        case "package": {
            const pip = String(event.pip ?? "");
            const status = String(event.status ?? "");
            if (pip && status === "installing") {
                next.current = pip; // the footer shows what is IN FLIGHT, not the last finished one
                next.phase = "installing";
            }
            const settled = status === "installed" || status === "failed" || status === "deferred";
            if (settled && pip && !next.counted.has(pip)) {
                next.counted.add(pip);
                const reported = Number(event.done);
                const incremented = Number.isFinite(reported) && reported > 0 ? reported : next.done + 1;
                next.done = Math.max(next.done, incremented);
                if (status === "failed")
                    next.failed += 1;
                if (status === "deferred")
                    next.deferred += 1;
            }
            else if (typeof event.done === "number") {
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
function mmss(seconds) {
    const total = Math.max(0, Math.round(seconds));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
/** Seconds left, from the observed rate; undefined until the first real sample. */
export function etaSeconds(state, now) {
    if (state.phase === "done" || state.done <= 0 || state.total <= 0)
        return undefined;
    const elapsed = Math.max(0.001, (now - state.startedAt) / 1000);
    const rate = state.done / elapsed;
    if (rate <= 0)
        return undefined;
    return Math.max(0, (state.total - state.done) / rate);
}
function bar(state, width) {
    const ratio = state.total > 0 ? Math.min(1, state.done / state.total) : 0;
    const exact = ratio * width;
    const full = Math.floor(exact);
    const partial = BLOCKS[Math.round((exact - full) * 8)] ?? "";
    return "█".repeat(full) + (partial && full < width ? partial : "") + "░".repeat(Math.max(0, width - full - (partial ? 1 : 0)));
}
/** One styled footer line: bar · percentage · counter · package · elapsed · ETA (+ failures). */
export function formatStatusBar(state, now, width = 20) {
    if (state.phase === "idle" || (state.phase === "resolving" && state.done === 0 && state.total === 0)) {
        return `${spinnerFrame(now)} polyrepl libraries: resolving…`;
    }
    const pct = state.total > 0 ? Math.floor((state.done / state.total) * 100) : 0;
    const eta = etaSeconds(state, now);
    const parts = [`▕${bar(state, width)}▏`, `${pct}%`, `${state.done}/${state.total}`];
    if (state.current)
        parts.push(state.current);
    parts.push(mmss((now - state.startedAt) / 1000));
    if (eta !== undefined)
        parts.push(`ETA ${mmss(eta)}`);
    if (state.failed > 0)
        parts.push(`✖${state.failed}`);
    if (state.phase === "done")
        parts.push(state.action === "completed" ? "✔" : state.action ?? "done");
    return parts.join(" · ");
}
/** ASCII fallback for surfaces without Unicode/ANSI (RPC, print mode, logs). */
export function formatPlainLine(state, now) {
    const pct = state.total > 0 ? Math.floor((state.done / state.total) * 100) : 0;
    const eta = etaSeconds(state, now);
    const tail = [state.current ?? "", `${Math.round((now - state.startedAt) / 1000)}s`];
    if (eta !== undefined)
        tail.push(`eta ${Math.round(eta)}s`);
    if (state.failed > 0)
        tail.push(`failed ${state.failed}`);
    return `polyrepl libraries: ${pct}% ${state.done}/${state.total} ${tail.join(" ")}`.trim();
}
/** Redraw throttle: the footer is refreshed at most every MIN_REDRAW_MS. */
export function shouldRedraw(lastDrawAt, now, minMs = MIN_REDRAW_MS) {
    if (lastDrawAt === undefined)
        return true;
    return now - lastDrawAt >= minMs;
}
