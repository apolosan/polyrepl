/** The token file lives next to the socket: <socketPath>.token. */
export declare function channelTokenPath(socketPath: string): string;
/** The token a live broker published. Empty string when absent or unreadable. */
export declare function readChannelToken(socketPath: string): string;
/** Publish the token for the broker (and for a host that adopts it later). Owner-only. */
export declare function writeChannelToken(socketPath: string, token: string): void;
/** Drop the published token. With expectedToken, only when it is still ours. */
export declare function removeChannelToken(socketPath: string, expectedToken?: string): void;
/** The environment copy wins; the file is the fallback. Empty when neither has one. */
export declare function resolveChannelToken(socketPath: string, env?: Record<string, string | undefined>): string;
