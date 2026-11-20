// src/clm/hooks.ts
// RF-CLM-029 / RF-CLM-STD-12: only events used by CLM wiring or its tests.
// Speculative no-op events were removed; add one back with a real handler.
export const CLM_HOOK_EVENTS = [
  "session_start",
  "session_end",
  "turn_end",
  "before_agent_start",
  "agent_start",
  "agent_end",
  "tool_call",
  "session_before_compact",
] as const;

export type HookEvent = (typeof CLM_HOOK_EVENTS)[number];

export type HookHandler = (payload: any) => void | { cancel: boolean } | Promise<void | { cancel: boolean }>;

const handlers = new Map<HookEvent, HookHandler[]>();

export function registerHook(event: HookEvent, handler: HookHandler): void {
  const list = handlers.get(event) ?? [];
  list.push(handler);
  handlers.set(event, list);
}

export function unregisterHook(event: HookEvent, handler: HookHandler): boolean {
  const list = handlers.get(event) ?? [];
  const idx = list.indexOf(handler);
  if (idx < 0) return false;
  list.splice(idx, 1);
  if (list.length === 0) handlers.delete(event);
  return true;
}

export function clearHooks(): void {
  handlers.clear();
}

export function getHookCount(event: HookEvent): number {
  return (handlers.get(event) ?? []).length;
}

export interface DispatchResult {
  cancel: boolean;
}

export async function dispatchHook(event: HookEvent, payload: any): Promise<DispatchResult> {
  const list = handlers.get(event) ?? [];
  let cancel = false;
  for (const h of list) {
    const r = await h(payload);
    if (r && typeof r === "object" && (r as { cancel?: boolean }).cancel) {
      cancel = true;
    }
  }
  return { cancel };
}
