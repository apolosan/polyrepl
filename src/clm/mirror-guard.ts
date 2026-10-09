// src/clm/mirror-guard.ts
// RF-CLM-036: mirror guard compatible with the polyrepl tool.
// Per-turn state: at most one non-polyrepl tool call is allowed.
// polyrepl itself is exempt (it can call many sub-tools as part of one logical call).
const byTurn = new Map<string, Set<string>>();

export function _resetForTests(): void {
  byTurn.clear();
}

export function beginTurnGuard(turnId: string): void {
  if (!byTurn.has(turnId)) byTurn.set(turnId, new Set());
}

export function endTurnGuard(turnId: string): void {
  byTurn.delete(turnId);
}

export function resetMirrorGuard(turnId: string): void {
  byTurn.delete(turnId);
}

/** RF-CLM-036: returns true if the tool call is allowed. */
export function canEditMirror(turnId: string, toolName: string): boolean {
  if (toolName === "polyrepl") return true;
  const seen = byTurn.get(turnId);
  if (!seen) return true;
  if (seen.size === 0) {
    seen.add(toolName);
    return true;
  }
  return false;
}
