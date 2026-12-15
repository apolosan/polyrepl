export interface BootInfo {
    cmd?: string;
    py: string;
    ipykernel: string;
    jc: string;
    zmq: string;
    kernel: string;
    conn: string;
}
export interface JupyterWireMessage {
    msg_type: string;
    content: Record<string, unknown>;
    header?: Record<string, unknown> | null;
    parent_header?: Record<string, unknown> | null;
    metadata?: unknown;
}
export type BridgeLine = {
    kind: "boot";
    info: BootInfo;
} | {
    kind: "msg";
    nonce: string;
    message: JupyterWireMessage;
} | {
    kind: "ret";
    nonce: string;
    text: string;
} | {
    kind: "req";
    nonce: string;
    payload: string;
} | {
    kind: "ok";
    nonce: string;
} | {
    kind: "err";
    nonce: string;
    error: string;
} | {
    kind: "notice";
    text: string;
} | {
    kind: "pong";
} | {
    kind: "other";
    text: string;
};
/** Decode the hex payload between a prefix and the trailing ">>". */
export declare function decodePayload(line: string, prefix: string): string;
/** Classify one bridge->host line; malformed lines degrade to {kind:"other"}. */
export declare function parseBridgeLine(line: string): BridgeLine;
export declare function buildCmdExecute(nonce: string, code: string): string;
export declare function buildCmdInterrupt(): string;
export declare function buildCmdShutdown(): string;
export declare function buildCmdPing(): string;
export declare function buildCmdKillKernel(): string;
/** RF-88 (M3e): feed the sub-LLM answer back to a kernel-side blocked llm_query. */
export declare function buildCmdResume(nonce: string, value: string): string;
