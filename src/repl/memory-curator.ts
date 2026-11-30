// src/repl/memory-curator.ts
// RF-MEM-01..08 / RNF-MEM-01 — the AGENT_STATE memory curator.
// ONE sub-LLM call per turn names (or updates) the turn's memory under an
// objective, machine-checked key and selects the stored memories the main
// agent most needs next (recall). Pure module: the host injects llmQuery and
// persists the result in the shared cross-REPL map.
//
// Pattern record: Strategy (injected llmQuery, deterministic fallback strategy)
// + Specification (validateMemoryKey is the single naming spec, enforced in code,
// never trusted to the prompt). Rejected: a second recall call (user choice:
// one call per turn) and per-language registration (six copies of one rule).
import { GOAL_OFF_NOTICE, isPolyreplActive } from "./tool-active-state.js";
import { t, type LocaleId } from "../i18n/index.js";
import { withLocaleDirective } from "../i18n/prompts.js";

export const MEMORY_MARK = "__memory__";
/** Closed vocabulary for the LAST key segment: what kind of fact is remembered. */
export const MEMORY_ASPECTS = [
  "decision", "finding", "status", "plan", "fix", "bug", "risk",
  "config", "result", "todo", "api", "path", "spec", "note",
] as const;

const FORBIDDEN = new Set([
  "ran", "run", "tmp", "temp", "data", "misc", "stuff", "info", "thing", "things", "value", "values",
  "output", "script", "code", "snippet", "lua", "python", "py", "js", "javascript", "node", "shell",
  "bash", "sh", "julia", "lisp", "sbcl", "polyrepl", "agent", "memory", "context", "turn", "new", "old",
  "final", "misc", "foo", "bar", "baz", "key",
]);
const STOP = new Set(["the", "and", "for", "with", "from", "into", "that", "this", "then", "than", "are", "was", "were", "has", "have", "all", "any", "not", "but", "its"]);
const KEY_SHAPE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+){2,4}$/;
const KEY_MIN = 8;
const KEY_MAX = 48;
const SUMMARY_MAX_BYTES = 280;
const CATALOG_MAX = 60;
const RECALL_MAX = 5;
const RESERVED_MARKER = /\[(?:[A-ZÀ-ÖØ-Ý_]+)\]/;

export interface MemoryEntry { __memory__: true; summary: string; updated_at: string; turns: number }
export interface CatalogItem { key: string; summary: string; updated_at: string }
export interface Curation {
  saved: { key: string; entry: MemoryEntry } | null;
  recall: Array<{ key: string; summary: string }>;
  degraded?: string;
}
export type CuratorQuery = (prompt: string, opts?: Record<string, unknown>) => Promise<string>;

function bytes(s: string): number { return Buffer.byteLength(s, "utf8"); }
function clip(s: string, max: number): string {
  if (bytes(s) <= max) return s;
  let out = "";
  for (const ch of s) { if (bytes(out + ch) > max) break; out += ch; }
  return out;
}
function isMemory(v: unknown): v is MemoryEntry {
  return typeof v === "object" && v !== null && (v as Record<string, unknown>)[MEMORY_MARK] === true && typeof (v as MemoryEntry).summary === "string";
}

/**
 * RF-MEM-01/02: the naming specification. A valid key is lowercase snake_case
 * `<domain>_<subject>[_<detail>..]_<aspect>` (3 to 5 segments, 8..48 chars), no
 * numeric-only or filler segments, aspect from MEMORY_ASPECTS. A key whose
 * subject (every segment but the aspect) matches an existing memory resolves to
 * that memory (same subject -> update in place); a key held by plain user data is rejected.
 */
export function validateMemoryKey(key: unknown, state: Record<string, unknown>): { ok: true; key: string } | { ok: false; reason: string } {
  if (typeof key !== "string") return { ok: false, reason: "not a string" };
  if (key.length < KEY_MIN || key.length > KEY_MAX) return { ok: false, reason: "length" };
  if (!KEY_SHAPE.test(key)) return { ok: false, reason: "shape" };
  const segs = key.split("_");
  if (!(MEMORY_ASPECTS as readonly string[]).includes(segs[segs.length - 1]!)) return { ok: false, reason: "aspect" };
  for (const s of segs) {
    if (/^\d+$/.test(s)) return { ok: false, reason: "numeric segment" };
    if (FORBIDDEN.has(s)) return { ok: false, reason: "forbidden token " + s };
  }
  if (key in state) return isMemory(state[key]) ? { ok: true, key } : { ok: false, reason: "user data key" };
  // Same subject = every segment but the aspect; a broader match would overwrite unrelated facts.
  const subject = segs.slice(0, -1).join("_");
  const same = Object.keys(state).find((k) => isMemory(state[k]) && k.slice(0, k.lastIndexOf("_")) === subject);
  return { ok: true, key: same ?? key };
}

/** RF-MEM-03: memory entries only, newest first, bounded. */
export function memoryCatalog(state: Record<string, unknown>): CatalogItem[] {
  return Object.entries(state)
    .filter(([k, v]) => !k.startsWith("__") && isMemory(v))
    .map(([key, v]) => ({ key, summary: (v as MemoryEntry).summary, updated_at: String((v as MemoryEntry).updated_at ?? "") }))
    .sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0))
    .slice(0, CATALOG_MAX);
}

/** RF-MEM-10: `known` = keys the main agent already saw under the current (session, GOAL); never recalled again. */
export interface CuratorInput {
  goal: string;
  script: string;
  output: string;
  now?: () => string;
  known?: ReadonlySet<string>;
  /** RF-GOAL-OFF-04: root for the single GOAL kill-switch evaluator. */
  projectRoot?: string;
  /** RF-MEM-I18N: UI locale of the section, the fallback summary and the sub-LLM reply. */
  locale?: LocaleId;
}

/** RF-MEM-04: one bounded prompt for naming + recall. */
export function buildCuratorPrompt(input: CuratorInput & { catalog: CatalogItem[] }): string {
  return withLocaleDirective(curatorPromptBody(input), input.locale);
}
function curatorPromptBody(input: CuratorInput & { catalog: CatalogItem[] }): string {
  const catalog = input.catalog.map((c) => "- " + c.key + ": " + clip(c.summary, 160)).join("\n") || "(empty)";
  return [
    "You curate the shared AGENT_STATE memory of a coding agent. Return JSON only: {\"key\": string, \"summary\": string, \"recall\": string[]}.",
    "KEY RULES (enforced by code; a violating key is discarded):",
    "1. lowercase snake_case, 3 to 5 segments, 8-48 chars: <domain>_<subject>[_<detail>]_<aspect>.",
    "2. domain = project area (e.g. envelope, goal, parser, build); subject = the concrete thing; never a language or tool name.",
    "3. aspect (last segment) MUST be one of: " + MEMORY_ASPECTS.join(", ") + ".",
    "4. forbidden segments: filler words (ran, tmp, data, misc, value, output, script, code, new, old), numbers, dates.",
    "5. reuse: if this turn continues a topic already in CATALOG, return that EXACT existing key so it is updated in place.",
    "SUMMARY: one factual sentence (<= 280 bytes) with concrete facts (paths, numbers, decisions) the agent must remember; no markup.",
    "RECALL: up to " + RECALL_MAX + " CATALOG keys, most relevant first, whose facts the agent needs for the GOAL or next step; [] when none helps.",
    ...(input.known && input.known.size > 0
      ? ["ALREADY KNOWN (the agent has them; never put them in RECALL, reuse as KEY is fine): " + clip([...input.known].join(", "), 2000)]
      : []),
    "GOAL: " + (clip(input.goal, 600) || "(none)"),
    "SCRIPT (truncated): " + clip(input.script, 2500),
    "OUTPUT (truncated): " + clip(input.output, 2500),
    "CATALOG:",
    clip(catalog, 8000),
  ].join("\n");
}

/** First balanced, string-aware `{...}` object in `text` that parses as JSON; undefined when none. */
export function extractJsonObject(text: string): unknown {
  const t = text.replace(/<think>[\s\S]*?<\/think>/gi, " ");
  try { return JSON.parse(t.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim()); } catch { /* decorated reply: scan */ }
  for (let i = t.indexOf("{"); i >= 0; i = t.indexOf("{", i + 1)) {
    let depth = 0, inStr = false;
    for (let j = i; j < t.length; j++) {
      const c = t[j]!;
      if (inStr) { if (c === "\\") j++; else if (c === '"') inStr = false; }
      else if (c === '"') inStr = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        try { return JSON.parse(t.slice(i, j + 1)); } catch { break; }
      }
    }
  }
  return undefined;
}

/** RF-MEM-05: strict shape, tolerant framing (prose / <think> / fences around the object); null on anything malformed. */
export function parseCuratorReply(raw: string, catalogKeys: ReadonlySet<string>): { key: string; summary: string; recall: string[] } | null {
  const parsed = extractJsonObject(String(raw ?? ""));
  if (parsed === null || parsed === undefined || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const o = parsed as Record<string, unknown>;
  if (typeof o.key !== "string" || typeof o.summary !== "string") return null;
  const summary = clip(o.summary.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim(), SUMMARY_MAX_BYTES);
  if (summary.length === 0 || RESERVED_MARKER.test(summary)) return null;
  const recall: string[] = [];
  for (const k of Array.isArray(o.recall) ? o.recall : []) {
    if (typeof k === "string" && catalogKeys.has(k) && !recall.includes(k)) recall.push(k);
    if (recall.length >= RECALL_MAX) break;
  }
  return { key: o.key, summary, recall };
}

function words(s: string): string[] {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w) && !FORBIDDEN.has(w) && !/^\d+$/.test(w));
}

/** RF-MEM-07: deterministic fallback — a valid key from the GOAL only (script lines yield code-word keys), overlap recall. */
function fallback(input: CuratorInput, state: Record<string, unknown>, catalog: CatalogItem[], notice: string): Curation {
  const source = input.goal.trim();
  const picked = [...new Set(words(source))].slice(0, 3);
  let saved: Curation["saved"] = null;
  if (picked.length >= 2) {
    const v = validateMemoryKey([...picked, "note"].join("_"), state);
    if (v.ok) {
      const firstLine = input.output.split("\n").map((l) => l.trim()).find((l) => /[\p{L}\p{N}]/u.test(l)) ?? "";
      const summary = clip((t("memory.workedOn", { goal: source.replace(/[.\s]+$/, "") }, input.locale) + (firstLine ? t("memory.result", { line: firstLine }, input.locale) : ".")).replace(/\s+/g, " ").replace(RESERVED_MARKER, ""), SUMMARY_MAX_BYTES);
      saved = { key: v.key, entry: entryFor(state, v.key, summary, input) };
    }
  }
  const terms = new Set(words(input.goal + " " + input.script));
  const recall = catalog
    .filter((c) => c.key !== saved?.key && !input.known?.has(c.key))
    .map((c) => ({ c, score: words(c.key.replace(/_/g, " ") + " " + c.summary).filter((w) => terms.has(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ c }) => ({ key: c.key, summary: c.summary }));
  return { saved, recall, degraded: notice };
}

function entryFor(state: Record<string, unknown>, key: string, summary: string, input: CuratorInput): MemoryEntry {
  const prev = state[key];
  const turns = isMemory(prev) && Number.isFinite(prev.turns) ? prev.turns + 1 : 1;
  return { __memory__: true, summary, updated_at: input.now?.() ?? new Date().toISOString(), turns };
}

/** RF-MEM-02/06/07 + RNF-MEM-01: one provider call; never throws. */
export async function curateTurn(input: CuratorInput & { state: Record<string, unknown> }, query?: CuratorQuery): Promise<Curation> {
  if (!isPolyreplActive(input.projectRoot)) {
    return { saved: null, recall: [], degraded: GOAL_OFF_NOTICE };
  }
  const { state } = input;
  const catalog = memoryCatalog(state);
  if (!query) return fallback(input, state, catalog, t("memory.notice.curateUnavailable", {}, input.locale));
  let raw: string;
  try {
    raw = await query(buildCuratorPrompt({ ...input, catalog }), { phase: "memory.curate", maxTokens: 400 });
  } catch (err) {
    return fallback(input, state, catalog, t("memory.notice.curateFailed", { err: err instanceof Error ? err.message : String(err) }, input.locale));
  }
  const parsed = parseCuratorReply(raw, new Set(catalog.map((c) => c.key)));
  if (!parsed) return fallback(input, state, catalog, t("memory.notice.malformedReply", {}, input.locale));
  const v = validateMemoryKey(parsed.key, state);
  if (!v.ok) {
    const fb = fallback(input, state, catalog, t("memory.notice.keyRejected", { reason: v.reason }, input.locale));
    return { ...fb, recall: pick(parsed.recall, catalog, fb.saved?.key, input.known) };
  }
  return { saved: { key: v.key, entry: entryFor(state, v.key, parsed.summary, input) }, recall: pick(parsed.recall, catalog, v.key, input.known) };
}

function pick(keys: string[], catalog: CatalogItem[], savedKey?: string, known?: ReadonlySet<string>): Array<{ key: string; summary: string }> {
  const byKey = new Map(catalog.map((c) => [c.key, c.summary]));
  return keys.filter((k) => k !== savedKey && byKey.has(k) && !known?.has(k)).map((k) => ({ key: k, summary: byKey.get(k)! }));
}

/** RF-MEM-06/09: body of the [MEMORY]/[MEMÓRIA] section; "" when nothing to show. */
export function renderMemorySection(c: Pick<Curation, "saved" | "recall" | "degraded">, locale?: LocaleId): string {
  // RF-MEM-I18N-01: saved and recalled items share one labeled-list layout; the notice closes the block.
  const lines: string[] = [];
  if (c.saved) lines.push(t("memory.saved", {}, locale), "- " + c.saved.key + ": " + c.saved.entry.summary);
  if (c.recall.length > 0) lines.push(t("memory.recall", {}, locale), ...c.recall.map((r) => "- " + r.key + ": " + r.summary));
  if (c.degraded) lines.push(t("memory.degraded", { notice: c.degraded }, locale));
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// RF-MEM-11: an explicit memory question from the main agent (polyrepl `memory_query`), any turn.
// ---------------------------------------------------------------------------
export const MEMORY_QUERY_MAX = 500;
const ANSWER_MAX_BYTES = 1200;

export interface MemoryAnswer { question: string; answer: string; cited: Array<{ key: string; summary: string }>; degraded?: string }

export function buildMemoryQueryPrompt(question: string, catalog: CatalogItem[], locale?: LocaleId): string {
  return withLocaleDirective(memoryQueryPromptBody(question, catalog), locale);
}
function memoryQueryPromptBody(question: string, catalog: CatalogItem[]): string {
  const lines = catalog.map((c) => "- " + c.key + ": " + clip(c.summary, 280)).join("\n") || "(empty)";
  return [
    "You answer a coding agent's question from its stored AGENT_STATE memories ONLY. Return JSON only: {\"answer\": string, \"keys\": string[]}.",
    "ANSWER: one or two factual sentences (<= " + ANSWER_MAX_BYTES + " bytes) grounded in CATALOG; say so when CATALOG holds nothing relevant. Never invent facts.",
    "KEYS: up to " + RECALL_MAX + " CATALOG keys that support the answer, most relevant first; [] when none.",
    "QUESTION: " + clip(question, MEMORY_QUERY_MAX),
    "CATALOG:",
    clip(lines, 12000),
  ].join("\n");
}

// The answer is model text shown inside [MEMORY]: neutralize anything shaped like an envelope header.
function neutralize(text: string): string {
  return text.replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/g, " ").replace(/^\s*#+\s*\[/gm, "[").trim();
}

function overlap(question: string, catalog: CatalogItem[]): Array<{ key: string; summary: string }> {
  const terms = new Set(words(question));
  return catalog
    .map((c) => ({ c, score: words(c.key.replace(/_/g, " ") + " " + c.summary).filter((w) => terms.has(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, RECALL_MAX)
    .map(({ c }) => ({ key: c.key, summary: c.summary }));
}

/** RF-MEM-11: one provider call; never throws; degrades to term overlap with a notice. */
export async function answerMemoryQuery(
  question: string,
  state: Record<string, unknown>,
  query?: CuratorQuery,
  projectRoot?: string,
  locale?: LocaleId,
): Promise<MemoryAnswer> {
  if (!isPolyreplActive(projectRoot)) {
    return { question: clip(neutralize(question), MEMORY_QUERY_MAX), answer: "", cited: [], degraded: GOAL_OFF_NOTICE };
  }
  const q = clip(neutralize(question), MEMORY_QUERY_MAX);
  // The full stored summary, not the catalog's preview: an explicit question always gets the current fact.
  const catalog = memoryCatalog(state).map((c) => ({ ...c, summary: (state[c.key] as MemoryEntry).summary }));
  const fallback = (notice: string): MemoryAnswer => {
    const cited = overlap(q, catalog);
    return {
      question: q,
      answer: t(cited.length > 0 ? "memory.answer.overlap" : "memory.answer.noMatch", {}, locale),
      cited,
      degraded: notice,
    };
  };
  if (catalog.length === 0) return { question: q, answer: t("memory.answer.empty", {}, locale), cited: [] };
  if (!query) return fallback(t("memory.notice.queryUnavailable", {}, locale));
  let raw: string;
  try {
    raw = await query(buildMemoryQueryPrompt(q, catalog), { phase: "memory.query", maxTokens: 500 });
  } catch (err) {
    return fallback(t("memory.notice.queryFailed", { err: err instanceof Error ? err.message : String(err) }, locale));
  }
  const parsed = extractJsonObject(String(raw ?? "")) ?? null;
  const o = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  if (!o || typeof o.answer !== "string" || neutralize(o.answer) === "") return fallback(t("memory.notice.malformedAnswer", {}, locale));
  const byKey = new Map(catalog.map((c) => [c.key, c.summary]));
  const keys = (Array.isArray(o.keys) ? o.keys : []).filter((k, i, a): k is string => typeof k === "string" && byKey.has(k) && a.indexOf(k) === i);
  return {
    question: q,
    answer: clip(neutralize(o.answer), ANSWER_MAX_BYTES),
    cited: keys.slice(0, RECALL_MAX).map((key) => ({ key, summary: byKey.get(key)! })),
  };
}

/** RF-MEM-11: the explicit-question block of the [MEMORY]/[MEMÓRIA] section. */
export function renderMemoryAnswer(a: MemoryAnswer, locale?: LocaleId): string {
  const lines = [t("memory.query", { q: a.question }, locale), t("memory.answer", { a: a.answer.replace(/\n+/g, " ") }, locale)];
  for (const c of a.cited) lines.push("- " + c.key + ": " + neutralize(c.summary).replace(/\n+/g, " "));
  if (a.degraded) lines.push(t("memory.degraded", { notice: a.degraded }, locale));
  return lines.join("\n");
}
