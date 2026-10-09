// src/clm/one-tool-per-turn.ts
// RF-CLM-037: one tool per turn (compatible with polyrepl).
// Tracks tool invocations per turn; queries are advisory.
const byTurn = new Map<string, string[]>();

export function _resetForTests(): void {
  byTurn.clear();
}

export function recordToolCall(turnId: string, toolName: string): void {
  const list = byTurn.get(turnId) ?? [];
  list.push(toolName);
  byTurn.set(turnId, list);
}

export function getToolCount(turnId: string): number {
  return (byTurn.get(turnId) ?? []).length;
}

export function isOnlyTool(turnId: string, toolName: string): boolean {
  // Returns true when this would be the FIRST call in the turn (no calls yet).
  // The toolName parameter is for future filtering; current implementation treats
  // any first-call as a positive match.
  return (byTurn.get(turnId) ?? []).length === 0;
}

export function getFirstTool(turnId: string): string | undefined {
  return (byTurn.get(turnId) ?? [])[0];
}

export function clearTurn(turnId: string): void {
  byTurn.delete(turnId);
}
