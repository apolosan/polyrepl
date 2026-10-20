// src/repl/subtasks.ts — sub-LLM subtask decomposition pipeline for the
// [SUBTASKS] section of the polyrepl envelope.
//
// RF-160: subtask decomposition pipeline (sub-LLM) with deterministic fallback.
// RF-161: trunk/branch/individual + parallel/sequential classification.
// RF-166: context-aware decomposition — anchored to the rolling session [CONTEXT]
//         (context_general) so branches EXTEND the running narrative and
//         individuals are ORTHOGONAL to it. First-call path (no prior context)
//         decomposes the SCRIPT alone.
// RNF-27: subtasks never break the main turn (Fall-back degradation).
// RNF-28: deterministic ordering (trunk first, then branch, then individual;
//         parallel-mode ahead of sequential-mode within each kind).
//
// Design patterns (design-patterns MCP consultation 2026-08-29):
// - Prompt Chaining: single-shot decomposition prompt; sub-LLM returns a
//   structured JSON list (no chaining required for sub-tasks since the
//   decomposition is one-shot).
// - Strategy: injected SubtaskLlmQuery (the per-turn rlm.llmQuery in
//   production, FakeBackend in test).
// - Fall-back: every failure path degrades to a synthetic single trunk +
//   explicit notice; the main turn NEVER throws from this pipeline.
// - Invariant enforcement: the result MUST contain exactly one trunk; the
//   parser rejects 0-trunk / multi-trunk responses and the generator injects
//   a synthetic trunk when the sub-LLM omits it.
//
// Mirrors the existing src/repl/context.ts structure (prompt builder, parser,
// generator, RNF caps, degradation notices).

/** RNF-27: hard cap for the SUBTASKS prompt evidence (script body), in chars. */
import { t as i18nT } from "../i18n/index.js";

export const SUBTASKS_CAP = 4000;
/** RF-166: hard cap for the previous [CONTEXT] carried into the prompt, in chars. */
const CONTEXT_EVIDENCE_CAP = 2000;
/** Per-title length cap (UI brevity). */
const SUBTASK_TITLE_CAP = 80;
/**
 * RF-167: maximum number of subtasks per polyrepl invocation.
 * 1 trunk (executed by the main agent) + up to 2 non-trunk tasks dispatched to
 * subagents. With the decomposition sub-LLM that is 3 RLM calls per turn, so a
 * polyrepl call never invokes more than 4 LLMs in total (3 sub-LLMs + main).
 */
export const SUBTASK_MAX_COUNT = 3;

export type SubtaskKind = "trunk" | "branch" | "individual";
export type SubtaskMode = "parallel" | "sequential";

export interface Subtask {
  /** Human-readable, user-facing title (max 80 chars, trimmed). */
  title: string;
  /** Role in the multi-agent dispatch. */
  kind: SubtaskKind;
  /** Execution mode relative to the trunk and to other tasks. */
  mode: SubtaskMode;
}

/** RF-167: every polyrepl backend has a decomposition profile. */
export type SubtaskLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";

const LANGUAGE_PROFILE: Record<SubtaskLanguage, { label: string; fence: string }> = {
  lua: { label: "Lua script", fence: "```lua" },
  python: { label: "Python script", fence: "```python" },
  js: { label: "JavaScript script", fence: "```js" },
  julia: { label: "Julia script", fence: "```julia" },
  lisp: { label: "Common Lisp script", fence: "```lisp" },
  shell: { label: "POSIX shell script", fence: "```bash" },
};

export interface SubtaskRequest {
  /** The user-supplied [INPUT] script (capped before sending to sub-LLM). */
  input: string;
  /** RF-94/RF-167: language hint for the prompt fence + INPUT label. */
  language: SubtaskLanguage;
  /**
   * RF-166: rolling session [CONTEXT] (context_general) — anchors the
   * decomposition to the running narrative so branches EXTEND the context
   * thread and individuals are ORTHOGONAL to it. Omitted on the first turn
   * (no prior context). Capped before sending to the sub-LLM.
   */
  previousContext?: string;
}

export interface SubtaskState {
  /** Ordered, classified, validated subtasks (canonical order — RNF-28). */
  subtasks: Subtask[];
  /** ISO-8601 UTC timestamp of this update. */
  updated_at: string;
}

export interface SubtaskResult {
  /** New state, or a synthetic fallback state. NEVER null (RNF-27). */
  state: SubtaskState;
  /** True when at least one sub-LLM call succeeded. */
  llmUsed: boolean;
  /** Optional explicit degradation notice (RNF-27). */
  notice?: string;
  /** True when a synthetic trunk was injected (sub-LLM response lacked one). */
  trunkInjected?: boolean;
  /** RF-166: true when the decomposition was anchored to a previous [CONTEXT]. */
  contextAnchored?: boolean;
}

/**
 * RF-SYNTHETIC-NOTICE-LOCALE: resolve the synthetic fallback notice
 * lazily (per call) so it always reflects the active UI locale.
 * Previously a module-load const; that masked locale switches, similar
 * to the REFLECTION_NOTICE bug fixed in envelope.ts.
 */
function getNoticeNoLlm(): string {
  return i18nT("notice.noLlm.subtasks");
}

/** Injected sub-LLM call (Strategy seam; the per-turn rlm.llmQuery in production). */
export type SubtaskLlmQuery = (prompt: string) => Promise<string>;

function cap(text: string, max: number): string {
  return text.length <= max
    ? text
    : text.slice(0, max) + `\n… [+${text.length - max} chars cut from prompt evidence]`;
}

function trimTitle(title: unknown): string {
  if (typeof title !== "string") return "";
  const trimmed = title.trim();
  return trimmed.length <= SUBTASK_TITLE_CAP
    ? trimmed
    : trimmed.slice(0, SUBTASK_TITLE_CAP);
}

function isKind(v: unknown): v is SubtaskKind {
  return v === "trunk" || v === "branch" || v === "individual";
}
function isMode(v: unknown): v is SubtaskMode {
  return v === "parallel" || v === "sequential";
}

/**
 * Build the decomposition prompt for one script. Single-shot — no chaining.
 *
 * RF-166: when `previousContext` is supplied (a non-empty string), the prompt
 * is anchored to the running session narrative — branches EXTEND the context
 * thread, individuals are ORTHOGONAL to it, and the trunk is positioned as
 * the NEXT STEP in that narrative. First-call path (no previousContext): the
 * sub-LLM decomposes the SCRIPT alone.
 */
export function buildSubtasksPrompt(
  input: string,
  language: SubtaskLanguage,
  opts: { previousContext?: string } = {},
): string {
  const profile = LANGUAGE_PROFILE[language] ?? LANGUAGE_PROFILE.lua;
  const scriptLabel = profile.label;
  const fenceOpen = profile.fence;
  const prev = opts.previousContext ?? "";
  const trimmedPrev = prev.trim();
  const hasPrev = trimmedPrev.length > 0;

  const contextBlock = hasPrev
    ? [
        "PREVIOUS CONTEXT (the previous context — the agent's running session narrative — anchored to this decomposition)",
        "```text",
        cap(trimmedPrev, CONTEXT_EVIDENCE_CAP),
        "```",
        "",
        "CONTEXT-AWARE RULES (RF-166)",
        "- The trunk MUST be positioned as the NEXT STEP in the context narrative",
        "  (the action that advances what the agent has been doing).",
        "- branches should EXTEND the context thread (accessory work that completes",
        "  the current story, reads/writes the trunk's AGENT_STATE).",
        "- individuals must be ORTHOGONAL to the context (separate concern, no",
        "  dependency on the running narrative).",
        "",
      ]
    : [
        "FIRST-CALL PATH — no previous [CONTEXT] available",
        "- Decompose based on the SCRIPT alone.",
        "- The trunk is the main work the agent must execute.",
        "- branches are accessories that depend on the trunk.",
        "- individuals are independent work without dependencies on the trunk.",
        "",
      ];

  return [
    "You are the task-decomposition planner for an AI coding agent driving a polyglot REPL.",
    "Analyze the SCRIPT below and decompose it into a JSON array of SUBTASKS.",
    "Each subtask has exactly THREE fields: title, kind, mode.",
    "",
    "KINDS (the role a task plays in execution):",
    "- trunk        : the MAIN work the agent itself will execute (exactly ONE per request).",
    "- branch       : an accessory that depends on / accompanies the trunk (reads trunk's",
    "                 AGENT_STATE, runs alongside or after it).",
    "- individual   : independent work with no dependency on the trunk (separate concern).",
    "",
    "MODES (the execution timing relative to the trunk):",
    "- parallel     : runs SIMULTANEOUSLY with the trunk or other parallel tasks.",
    "- sequential   : WAITS for preceding tasks to finish before starting (needs their",
    "                 AGENT_STATE / context to proceed).",
    "",
    ...contextBlock,
    `SCRIPT (${scriptLabel}, may be truncated to ${SUBTASKS_CAP} chars)`,
    fenceOpen,
    cap(input, SUBTASKS_CAP),
    "```",
    "",
    "OUTPUT CONTRACT",
    "- Return ONLY the JSON array — NO preamble, NO closing remarks, NO markdown fence.",
    "- At most " + SUBTASK_MAX_COUNT + " subtasks total (1 trunk + up to 2 non-trunk):",
    "  one polyrepl invocation must never fan out beyond 3 sub-LLM tasks.",
    "- Every title <= 80 chars, trimmed, concrete (action verb + object when possible).",
    "- One trunk is mandatory; zero or multiple trunks is INVALID (will be rejected).",
    "",
    "Example shape:",
    '[{"title":"compute totals","kind":"trunk","mode":"parallel"},',
    ' {"title":"write report","kind":"branch","mode":"sequential"}]',
  ].join("\n");
}

/**
 * Parse the sub-LLM response into a structured Subtask list.
 *
 * Robustness:
 * - tolerates prose + markdown fences wrapping the JSON;
 * - drops entries with invalid kind/mode silently (validation upstream);
 * - enforces exactly-one-trunk invariant — throws when missing or duplicated;
 * - bounds each title to SUBTASK_TITLE_CAP chars after trim.
 */
export function parseSubtasksResponse(raw: string): Subtask[] {
  const text = raw.trim();
  if (text === "") throw new Error("invalid subtasks json: empty response");
  // Extract the first JSON-array-shaped substring (greedy bracket scan).
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("invalid subtasks json: no JSON array found");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`invalid subtasks json: ${reason}`);
  }
  if (!Array.isArray(parsed)) {
    throw new Error("invalid subtasks json: top-level must be an array");
  }
  if (parsed.length === 0) {
    throw new Error("invalid subtasks json: no subtasks returned");
  }
  const trunks: Subtask[] = [];
  const others: Subtask[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const kind = e.kind;
    const mode = e.mode;
    if (!isKind(kind) || !isMode(mode)) continue;
    const sub: Subtask = { title: trimTitle(e.title), kind, mode };
    if (sub.title === "") continue;
    if (kind === "trunk") trunks.push(sub);
    else others.push(sub);
  }
  if (trunks.length === 0) {
    throw new Error("invalid subtasks json: exactly one trunk required (got 0)");
  }
  if (trunks.length > 1) {
    throw new Error(
      `invalid subtasks json: exactly one trunk required (got ${trunks.length})`,
    );
  }
  return [...trunks, ...others].slice(0, SUBTASK_MAX_COUNT);
}

/**
 * Drop entries whose kind/mode are not in the canonical enum set.
 * Pure filter — never throws; never mutates the input.
 */
export function classifySubtasks(subtasks: readonly Subtask[]): Subtask[] {
  return subtasks.filter((s) => isKind(s.kind) && isMode(s.mode));
}

/**
 * Canonical ordering (RNF-28):
 *   1. trunk first;
 *   2. branches before individuals;
 *   3. within a kind, parallel-mode tasks precede sequential-mode tasks.
 * Pure, deterministic, no I/O.
 */
export function orderSubtasks(subtasks: readonly Subtask[]): Subtask[] {
  const valid = classifySubtasks(subtasks);
  const rankKind = (k: SubtaskKind): number =>
    k === "trunk" ? 0 : k === "branch" ? 1 : 2;
  const rankMode = (m: SubtaskMode): number => (m === "parallel" ? 0 : 1);
  return [...valid].sort((a, b) => {
    const rk = rankKind(a.kind) - rankKind(b.kind);
    if (rk !== 0) return rk;
    const rm = rankMode(a.mode) - rankMode(b.mode);
    if (rm !== 0) return rm;
    // Stable tiebreak on title (ASCII) for full determinism.
    return a.title < b.title ? -1 : a.title > b.title ? 1 : 0;
  });
}

/**
 * Synthetic fallback state — one trunk named "execute input" in parallel mode.
 * Used whenever the sub-LLM is absent, fails, or returns an invalid response.
 * NEVER throws to the caller; the main turn is protected by design.
 */
function fallbackSubtaskState(notice: string): { state: SubtaskState; notice: string } {
  return {
    state: {
      subtasks: [
        { title: "execute input", kind: "trunk", mode: "parallel" },
      ],
      updated_at: new Date().toISOString(),
    },
    notice,
  };
}

/**
 * Run the decomposition pipeline for one script (RF-160/RF-161/RF-166/RNF-27).
 *
 * Exactly one subcall when the LLM is present. Degradation (RNF-27): no
 * llmQuery OR a failed OR an invalid response yields a synthetic single-trunk
 * state + explicit notice. The pipeline NEVER throws — every error path is
 * caught and surfaces as a degradation notice so the main turn continues.
 *
 * RF-166: when `previousContext` is supplied, it threads into the prompt so
 * the sub-LLM anchors its decomposition to the running session narrative.
 */
export async function generateSubtasks(
  req: SubtaskRequest,
  llmQuery?: SubtaskLlmQuery,
  now: () => Date = () => new Date(),
): Promise<SubtaskResult> {
  const prev = (req.previousContext ?? "").trim();
  const contextAnchored = prev.length > 0;
  if (!llmQuery) {
    const fb = fallbackSubtaskState(getNoticeNoLlm());
    return { state: fb.state, llmUsed: false, notice: fb.notice, contextAnchored };
  }
  let raw: string;
  try {
    raw = (await llmQuery(buildSubtasksPrompt(req.input, req.language, { previousContext: req.previousContext }))).trim();
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    const fb = fallbackSubtaskState(
      `(subtasks unavailable — sub-LLM generation failed: ${reason})`,
    );
    return { state: fb.state, llmUsed: false, notice: fb.notice, contextAnchored };
  }
  let parsed: Subtask[];
  try {
    parsed = parseSubtasksResponse(raw);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    const fb = fallbackSubtaskState(`(subtasks unavailable — ${reason})`);
    return { state: fb.state, llmUsed: false, notice: fb.notice, contextAnchored };
  }
  // Defensive: if the LLM returned no trunk (shouldn't happen — parser enforces it),
  // inject a synthetic trunk to keep the envelope's one-trunk invariant intact.
  const trunks = parsed.filter((s) => s.kind === "trunk");
  if (trunks.length === 0) {
    parsed = [{ title: "execute input", kind: "trunk", mode: "parallel" }, ...parsed];
    const ordered = orderSubtasks(parsed);
    return {
      state: { subtasks: ordered, updated_at: now().toISOString() },
      llmUsed: true,
      notice: getNoticeNoLlm(),
      trunkInjected: true,
      contextAnchored,
    };
  }
  return {
    state: { subtasks: orderSubtasks(parsed), updated_at: now().toISOString() },
    llmUsed: true,
    contextAnchored,
  };
}
