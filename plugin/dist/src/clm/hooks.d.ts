export declare const CLM_HOOK_EVENTS: readonly ["session_start", "session_end", "turn_end", "before_agent_start", "agent_start", "agent_end", "tool_call", "session_before_compact"];
export type HookEvent = (typeof CLM_HOOK_EVENTS)[number];
export type HookHandler = (payload: any) => void | {
    cancel: boolean;
} | Promise<void | {
    cancel: boolean;
}>;
export declare function registerHook(event: HookEvent, handler: HookHandler): void;
export declare function unregisterHook(event: HookEvent, handler: HookHandler): boolean;
export declare function clearHooks(): void;
export declare function getHookCount(event: HookEvent): number;
export interface DispatchResult {
    cancel: boolean;
}
export declare function dispatchHook(event: HookEvent, payload: any): Promise<DispatchResult>;
