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
];
const handlers = new Map();
export function registerHook(event, handler) {
    const list = handlers.get(event) ?? [];
    list.push(handler);
    handlers.set(event, list);
}
export function unregisterHook(event, handler) {
    const list = handlers.get(event) ?? [];
    const idx = list.indexOf(handler);
    if (idx < 0)
        return false;
    list.splice(idx, 1);
    if (list.length === 0)
        handlers.delete(event);
    return true;
}
export function clearHooks() {
    handlers.clear();
}
export function getHookCount(event) {
    return (handlers.get(event) ?? []).length;
}
export async function dispatchHook(event, payload) {
    const list = handlers.get(event) ?? [];
    let cancel = false;
    for (const h of list) {
        const r = await h(payload);
        if (r && typeof r === "object" && r.cancel) {
            cancel = true;
        }
    }
    return { cancel };
}
