export interface BrokerHandle {
    socketPath: string;
    token: string;
}
export type BrokerSpawn = (bin: string, args: string[], env: Record<string, string | undefined>) => {
    unref?: () => void;
    pid?: number;
};
export interface BrokerDeps {
    spawn?: BrokerSpawn;
    execPath?: string;
    entryPath?: string;
    /** Target for POLYREPL_MCP_SOCK / POLYREPL_MCP_SOCK_TOKEN (defaults to process.env). */
    env?: NodeJS.ProcessEnv;
    /** Source of the kill switches (defaults to process.env). */
    processEnv?: Record<string, string | undefined>;
    /** Runtime carrying the extension: a `.ts` entry only runs under Bun. */
    runtime?: "bun" | "node";
}
/** Test isolation: forget every spawned broker (does not kill processes). */
export declare function resetBrokerForTests(): void;
/** RF-CONF-12: sibling of this module — `.ts` under the source tree, `.js` under dist. */
export declare function brokerEntryPath(moduleUrl: string): string;
/**
 * Start (or reuse) the broker for one project root and publish the channel contract in
 * `env` so the interpreter sessions inherit it at spawn time. Never throws: a broker that
 * cannot start simply leaves the CLI fallback in place.
 */
export declare function ensureMcpBroker(projectRoot: string, deps?: BrokerDeps): BrokerHandle | null;
/** RF-NMCP-029: upper bound of the per-turn readiness wait (debug RC7). */
export declare const MCP_BROKER_READY_TIMEOUT_MS = 2000;
/**
 * RF-NMCP-029: resolve true once the broker's socket is listening and its token file is
 * published, polling every `intervalMs` up to `timeoutMs` (clamped to 2 s). Never throws:
 * false (no broker, or not ready in time) leaves the bridges on their CLI fallback.
 */
export declare function waitForMcpBrokerReady(handle: BrokerHandle | null, opts?: {
    timeoutMs?: number;
    intervalMs?: number;
}): Promise<boolean>;
