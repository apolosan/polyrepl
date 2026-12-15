/** RF-CONF-09: deterministic, short, per-user socket path for one projectRoot. */
export declare function resolveSocketPath(projectRoot: string, env?: Record<string, string | undefined>): string;
export type UnlinkOutcome = "missing" | "unlinked" | "not-a-socket";
/** RF-CONF-09: remove a stale socket, and ONLY a socket. */
export declare function safeUnlinkSocket(socketPath: string): UnlinkOutcome;
