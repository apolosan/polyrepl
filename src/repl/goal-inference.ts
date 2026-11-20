// src/repl/goal-inference.ts
// RF-3215..RF-3218 / RNF-3206 — bounded inference + completion gate.
// Pure prompt/parser with an injected llmQuery (Strategy); failure is an explicit
// notice, never an invented objective or silent completion.
import { GOAL_OFF_NOTICE, isPolyreplActive } from "./tool-active-state.js";
import { validateCriteria, validateGoalText } from "./goal-state.js";

export const GOAL_PROMPT_EVIDENCE_CAP = 1500;
export type GoalLlmQuery = (prompt: string, opts?: Record<string, unknown>) => Promise<string>;

export interface InferenceResult {
  ok: boolean;
  objective: string;
  criteria: string[];
  doneSentence: string;
  notice: string;
}

function capped(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  let out = "";
  let used = 0;
  for (const ch of text) {
    const n = Buffer.byteLength(ch, "utf8");
    if (used + n > maxBytes) break;
    out += ch;
    used += n;
  }
  return out + String.fromCharCode(10) + "[+bytes cut]";
}

function degraded(notice: string): InferenceResult {
  return { ok: false, objective: "", criteria: [], doneSentence: "", notice };
}

export function buildGoalPrompt(request: string): string {
  return [
    "You define ONE objective for a polyrepl agent session.",
    "Return JSON only, with keys objective, criteria, done_sentence.",
    "objective: one verifiable sentence. criteria: at most 8 short strings. done_sentence: how completion is recognised.",
    "Never invent criteria that the request does not support. Do not add prose or markdown fences.",
    "REQUEST (truncated evidence)",
    capped(request, GOAL_PROMPT_EVIDENCE_CAP),
  ].join("\n");
}

export function parseGoalInference(raw: string): InferenceResult {
  const text = (raw ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  if (text.includes("<think>") && !text.includes("{")) return degraded("sub-LLM returned reasoning only, no text content");
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return degraded("sub-LLM returned malformed JSON"); }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return degraded("sub-LLM returned a non-object goal");
  const obj = parsed as Record<string, unknown>;
  const objective = validateGoalText(obj.objective);
  if (!objective.ok) return degraded("sub-LLM returned an invalid objective (" + objective.error + ")");
  const criteria = validateCriteria(obj.criteria);
  if (!criteria.ok) return degraded("sub-LLM returned invalid criteria (" + criteria.error + ")");
  const done = typeof obj.done_sentence === "string" ? validateGoalText(obj.done_sentence) : { ok: false as const, error: "invalid_type" as const };
  return {
    ok: true,
    objective: objective.value,
    criteria: criteria.value,
    doneSentence: done.ok ? done.value : "",
    notice: "",
  };
}

export async function inferGoal(request: string, llmQuery?: GoalLlmQuery, projectRoot?: string): Promise<InferenceResult> {
  if (!isPolyreplActive(projectRoot)) return degraded(GOAL_OFF_NOTICE);
  if (!llmQuery) return degraded("sub-LLM unavailable — goal inference did not run");
  try {
    return parseGoalInference(await llmQuery(buildGoalPrompt(request), { phase: "goal.infer", maxTokens: 512 }));
  } catch (err) {
    return degraded("sub-LLM inference failed: " + (err instanceof Error ? err.message : String(err)));
  }
}

export interface CompletionResult { complete: boolean; notice: string }

export async function evaluateCompletion(
  objective: string,
  criteria: readonly string[],
  turnEvidence: string,
  llmQuery?: GoalLlmQuery,
  projectRoot?: string,
): Promise<CompletionResult> {
  if (!isPolyreplActive(projectRoot)) return { complete: false, notice: GOAL_OFF_NOTICE };
  if (!llmQuery) return { complete: false, notice: "sub-LLM unavailable — goal kept ACTIVE" };
  const prompt = [
    "Decide whether the ACTIVE GOAL is complete from the evidence.",
    "Return JSON only: {complete: boolean, evidence: string[]}.",
    "OBJECTIVE: " + objective,
    "CRITERIA: " + criteria.map((c, i) => (i + 1) + ") " + c).join("; "),
    "TURN EVIDENCE (truncated): " + capped(turnEvidence, GOAL_PROMPT_EVIDENCE_CAP),
  ].join("\n");
  try {
    const raw = await llmQuery(prompt, { phase: "goal.complete", maxTokens: 256 });
    const parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim()) as Record<string, unknown>;
    if (parsed.complete !== true || !Array.isArray(parsed.evidence)) return { complete: false, notice: "criteria not all satisfied — goal kept ACTIVE" };
    const evidence = parsed.evidence.filter((x): x is string => typeof x === "string").map((x) => x.toLowerCase());
    // Criteria are prose; each quoted evidence string must appear in the real turn output.
    const haystack = turnEvidence.toLowerCase();
    const grounded = evidence.length >= Math.max(1, criteria.length) && evidence.every((e) => e.length > 0 && haystack.includes(e));
    return grounded ? { complete: true, notice: "" } : { complete: false, notice: "criteria not all grounded in evidence — goal kept ACTIVE" };
  } catch (err) {
    return { complete: false, notice: "completion evaluation failed: " + (err instanceof Error ? err.message : String(err)) };
  }
}
