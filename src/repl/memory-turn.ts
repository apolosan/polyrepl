import { recallLocale } from "../i18n/index.js";
// src/repl/memory-turn.ts
// RF-MEM-08 — host side of the memory curator: read the canonical cross-REPL
// map, curate ONE memory per turn, write it back so every REPL sees it.
// RF-MEM-10 — each memory index reaches the main agent at most once per (session, GOAL) scope.
import * as path from "node:path";
import { mergeSharedStateJson, readSharedState } from "../shell/bridge.mjs";
import { GOAL_OFF_NOTICE, isPolyreplActive } from "./tool-active-state.js";
import { answerMemoryQuery, curateTurn, type Curation, type CuratorQuery, type MemoryAnswer } from "./memory-curator.js";

export function sharedStatePath(projectRoot: string): string {
  return path.join(projectRoot, ".agent", "snapshots", "agent_state.json");
}

/** RF-MEM-10: a goal INSTANCE (text + creation time) inside one agent session; no goal is its own scope. */
export function memoryScope(session: string, goal: { text: string; createdAt: string } | null | undefined): string {
  return [session, goal?.createdAt ?? "", goal?.text ?? ""].join("\u0000");
}

// In-process on purpose: a new process is a new agent context, which must recall again.
const LEDGER_MAX_SCOPES = 64;
const ledger = new Map<string, Set<string>>();

function knownFor(scope: string): Set<string> {
  let keys = ledger.get(scope);
  if (keys) ledger.delete(scope);
  else keys = new Set();
  ledger.set(scope, keys); // LRU refresh
  while (ledger.size > LEDGER_MAX_SCOPES) ledger.delete(ledger.keys().next().value!);
  return keys;
}

export function resetRecallLedgerForTests(): void {
  ledger.clear();
}

/** Never throws: a failed read/write degrades with a notice. */
export async function applyMemoryTurn(
  projectRoot: string,
  turn: { goal: string; script: string; output: string },
  query?: CuratorQuery,
  scope?: string,
): Promise<Curation> {
  if (!isPolyreplActive(projectRoot)) {
    return { saved: null, recall: [], degraded: GOAL_OFF_NOTICE };
  }
  const file = sharedStatePath(projectRoot);
  let state: Record<string, unknown> = {};
  try { state = readSharedState(file); } catch { /* fail-safe: curate against an empty map */ }
  const known = scope === undefined ? undefined : knownFor(scope);
  const curation = await curateTurn({ ...turn, state, projectRoot, locale: recallLocale(projectRoot), ...(known ? { known } : {}) }, query);
  // Everything rendered in [MEMORY] this turn (saved + recalled) is now in the agent's context.
  if (known) for (const k of [...curation.recall.map((r) => r.key), ...(curation.saved ? [curation.saved.key] : [])]) known.add(k);
  if (!curation.saved) return curation;
  try {
    mergeSharedStateJson(file, { [curation.saved.key]: curation.saved.entry });
    return curation;
  } catch (err) {
    const notice = "memory not saved: " + (err instanceof Error ? err.message : String(err));
    return { ...curation, degraded: curation.degraded ? curation.degraded + "; " + notice : notice };
  }
}

/** RF-MEM-11: answer an explicit memory question against the shared map (read-only). Never throws. */
export async function answerMemoryTurn(projectRoot: string, question: string, query?: CuratorQuery): Promise<MemoryAnswer> {
  let state: Record<string, unknown> = {};
  try { state = readSharedState(sharedStatePath(projectRoot)); } catch { /* fail-safe: answer against an empty map */ }
  return answerMemoryQuery(question, state, query, projectRoot, recallLocale(projectRoot));
}
