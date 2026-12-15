import { type ClaudeHost } from "./host.js";
export declare function runMcpServer(opts?: {
    input?: NodeJS.ReadableStream;
    output?: NodeJS.WritableStream;
    env?: NodeJS.ProcessEnv;
    projectRoot?: string;
    control?: boolean;
}): Promise<{
    done: Promise<void>;
    host: Promise<ClaudeHost>;
}>;
