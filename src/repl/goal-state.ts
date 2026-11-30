import { t, type LocaleId } from "../i18n/index.js";
// src/repl/goal-state.ts
//
// RF-3201..RF-3214 / RNF-3201..RNF-3205 (plan RF-GOAL-01..14 / RNF-GOAL-01..05).
// Pure GOAL rules: validation, Memento patch shape, typed state machine and the
// model-visible surfaces. No fs, no pi, no provider imports — always testable.
//
// Pattern record (design-patterns MCP 2026-11-16): Typed State Machine for the
// transitions; Form Validation's bounded-field discipline for untrusted text;
// Fail-safe parser for corrupt persisted state. React-specific form tooling and
// Parallelization were rejected: this is a pure Node module with one actor.

const MAX_TEXT_BYTES = 1000;
const MAX_CRITERIA = 8;
const MAX_CRITERION_BYTES = 300;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
const UNICODE_SEPARATOR = /[\u2028\u2029]/;
const RESERVED_MARKER = /\[(?:REFLECTION|GOAL|SITUATION|CONTEXT)\]/i;

/** RF-GOAL-TTL-07: stale per-agent goal files die after seven days. */
export const GOAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** RF-GOAL-KEY-01: an agent key is a single safe path component. */
const AGENT_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export const GOAL_STATE_KEYS = [
  "__polyrepl_goal_active__",
  "__polyrepl_goal_text__",
  "__polyrepl_goal_origin__",
  "__polyrepl_goal_criteria__",
  "__polyrepl_goal_status__",
  "__polyrepl_goal_created_at__",
  "__polyrepl_goal_turn_id__",
] as const;

export type GoalOrigin = "explicit" | "inferred";
export type GoalStatus = "active" | "degraded";

export interface GoalState {
  active: true;
  text: string;
  origin: GoalOrigin;
  criteria: string[];
  status: GoalStatus;
  createdAt: string;
  turnId: string;
}

export type ValidationResult =
  | { ok: true; value: string }
  | { ok: false; error: "invalid_type" | "empty" | "too_long" | "unicode_separator" | "reserved_marker" };

function bytes(s: string): number {
  return Buffer.byteLength(s, "utf8");
}

function sanitize(input: unknown, cap: number): ValidationResult {
  if (typeof input !== "string") return { ok: false, error: "invalid_type" };
  if (UNICODE_SEPARATOR.test(input)) return { ok: false, error: "unicode_separator" };
  const value = input.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  if (value.length === 0) return { ok: false, error: "empty" };
  if (RESERVED_MARKER.test(value)) return { ok: false, error: "reserved_marker" };
  if (bytes(value) > cap) return { ok: false, error: "too_long" };
  return { ok: true, value };
}

/** Cut `input` to at most `maxBytes` UTF-8 bytes on a code-point boundary. */
export function clipBytes(input: string, maxBytes: number): string {
  let out = "";
  let used = 0;
  for (const ch of input) {
    const n = bytes(ch);
    if (used + n > maxBytes) break;
    out += ch;
    used += n;
  }
  return out;
}

/** RF-GOAL-KEY-01: reject empty, traversal, separator and control-character keys. */
export function isValidAgentKey(key: unknown): key is string {
  return typeof key === "string" && AGENT_KEY.test(key);
}

/** RF-GOAL-ISOLATION-02: one file per agent, inside `.agent/goals/`. */
export function goalAgentFileName(agentKey: string): string {
  return agentKey + ".json";
}

/** RF-GOAL-TTL-07: pure expiry check over the file's own updatedAt timestamp. */
export function isGoalExpired(updatedAt: unknown, nowMs: number, ttlMs = GOAL_TTL_MS): boolean {
  const at = typeof updatedAt === "string" ? Date.parse(updatedAt) : NaN;
  return Number.isFinite(at) && nowMs - at >= ttlMs;
}

export function validateGoalText(input: unknown): ValidationResult {
  return sanitize(input, MAX_TEXT_BYTES);
}

export type CriteriaResult =
  | { ok: true; value: string[] }
  | { ok: false; error: "not_array" | "too_many" | "invalid_item" };

export function validateCriteria(input: unknown): CriteriaResult {
  if (!Array.isArray(input)) return { ok: false, error: "not_array" };
  if (input.length > MAX_CRITERIA) return { ok: false, error: "too_many" };
  const value: string[] = [];
  for (const item of input) {
    const r = sanitize(item, MAX_CRITERION_BYTES);
    if (!r.ok) return { ok: false, error: "invalid_item" };
    value.push(r.value);
  }
  return { ok: true, value };
}

export function goalPatch(goal: GoalState): Record<string, unknown> {
  return {
    __polyrepl_goal_active__: true,
    __polyrepl_goal_text__: goal.text,
    __polyrepl_goal_origin__: goal.origin,
    __polyrepl_goal_criteria__: JSON.stringify(goal.criteria),
    __polyrepl_goal_status__: goal.status,
    __polyrepl_goal_created_at__: goal.createdAt,
    __polyrepl_goal_turn_id__: goal.turnId,
  };
}

export function clearGoalPatch(): Record<string, undefined> {
  const patch: Record<string, undefined> = {};
  for (const key of GOAL_STATE_KEYS) patch[key] = undefined;
  return patch;
}

export function parseGoalState(raw: Record<string, unknown> | null | undefined): GoalState | null {
  if (raw === null || raw === undefined || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (raw.__polyrepl_goal_active__ !== true) return null;
  const status = raw.__polyrepl_goal_status__;
  if (status !== "active" && status !== "degraded") return null;

  const text = validateGoalText(raw.__polyrepl_goal_text__);
  if (!text.ok) return null;

  const criteriaRaw = raw.__polyrepl_goal_criteria__;
  if (typeof criteriaRaw !== "string") return null;
  let decoded: unknown;
  try {
    decoded = JSON.parse(criteriaRaw);
  } catch {
    return null;
  }
  const criteria = validateCriteria(decoded);
  if (!criteria.ok) return null;

  const origin = raw.__polyrepl_goal_origin__;
  if (origin !== "explicit" && origin !== "inferred") return null;
  const createdAt = raw.__polyrepl_goal_created_at__;
  const turnId = raw.__polyrepl_goal_turn_id__;
  if (typeof createdAt !== "string" || createdAt.length === 0) return null;
  if (typeof turnId !== "string" || turnId.length === 0) return null;

  return {
    active: true,
    text: text.value,
    origin,
    criteria: criteria.value,
    status,
    createdAt,
    turnId,
  };
}

export type GoalEvent =
  | { type: "set" | "infer"; text: unknown; origin?: GoalOrigin; criteria: unknown; turnId: string; at: string }
  | { type: "degrade" | "noncompliant" | "complete" | "clear"; turnId: string };

function createGoal(event: Extract<GoalEvent, { type: "set" | "infer" }>, origin: GoalOrigin): GoalState {
  const text = validateGoalText(event.text);
  if (!text.ok) throw new Error("RF-3201: invalid goal text (" + text.error + ")");
  const criteria = validateCriteria(event.criteria);
  if (!criteria.ok) throw new Error("RF-3202: invalid goal criteria (" + criteria.error + ")");
  return {
    active: true,
    text: text.value,
    origin,
    criteria: criteria.value,
    status: "active",
    createdAt: event.at,
    turnId: event.turnId,
  };
}

export function transitionGoal(current: GoalState | null, event: GoalEvent): GoalState | null {
  switch (event.type) {
    case "set":
      return createGoal(event, event.origin ?? "explicit");
    case "infer":
      if (current !== null && current.status === "active") return current;
      return createGoal(event, "inferred");
    case "degrade":
      return current === null ? null : { ...current, status: "degraded", turnId: event.turnId };
    case "noncompliant":
      return current === null ? null : { ...current, status: "active", turnId: event.turnId };
    case "complete":
      return current !== null && current.status === "active" && current.turnId === event.turnId ? null : current;
    case "clear":
      return null;
  }
}

export function matchesTurnId(current: GoalState | null, turnId: string): boolean {
  return current === null || current.turnId === turnId;
}

export function goalGuideline(goal: GoalState | null): string {
  if (goal === null || goal.status !== "active") return "";
  const criteria = goal.criteria.map((c, i) => i + 1 + ") " + c).join("; ");
  return (
    "Use polyrepl to advance ACTIVE GOAL: " +
    goal.text +
    ". Acceptance criteria: " +
    criteria +
    ". Every polyrepl execution must advance this goal; do not substitute a different objective."
  );
}

function goalBody(goal: GoalState, locale?: LocaleId): string {
  // RF-GOAL-I18N-01: labels and rule follow the UI locale; the goal text and criteria are the user's own.
  const criteria = goal.criteria.map((c) => "- " + c).join("\n");
  return t("goal.objective", {}, locale) + " " + goal.text + "\n" + t("goal.criteria", {}, locale) + "\n" + criteria + "\n" + t("goal.rule", {}, locale);
}
export function goalSectionBody(goal: GoalState | null, locale?: LocaleId): string {
  return goal === null || goal.status !== "active" ? "" : goalBody(goal, locale);
}
export function goalResultBlock(goal: GoalState | null, label = "GOAL", locale?: LocaleId): string {
  return goal === null || goal.status !== "active" ? "" : "[" + label + "]\n" + goalBody(goal, locale);
}
