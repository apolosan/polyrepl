// src/repl/memory-turn.ts
// RF-MEM-08 — host side of the memory curator: read the canonical cross-REPL
// map, curate ONE memory per turn, write it back so every REPL sees it.
import * as path from "node:path";
import { mergeSharedStateJson, readSharedState } from "../shell/bridge.mjs";
import { curateTurn, type Curation, type CuratorQuery } from "./memory-curator.js";

export function sharedStatePath(projectRoot: string): string {
  return path.join(projectRoot, ".agent", "snapshots", "agent_state.json");
}

/** Never throws: a failed read/write degrades with a notice. */
export async function applyMemoryTurn(
  projectRoot: string,
  turn: { goal: string; script: string; output: string },
  query?: CuratorQuery,
): Promise<Curation> {
  const file = sharedStatePath(projectRoot);
  let state: Record<string, unknown> = {};
  try { state = readSharedState(file); } catch { /* fail-safe: curate against an empty map */ }
  const curation = await curateTurn({ ...turn, state }, query);
  if (!curation.saved) return curation;
  try {
    mergeSharedStateJson(file, { [curation.saved.key]: curation.saved.entry });
    return curation;
  } catch (err) {
    const notice = "memory not saved: " + (err instanceof Error ? err.message : String(err));
    return { ...curation, degraded: curation.degraded ? curation.degraded + "; " + notice : notice };
  }
}
