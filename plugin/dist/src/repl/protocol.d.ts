export interface SentinelOk {
    kind: "ok";
    nonce: string;
    /** RF-795: optional decoded payload (JSREPL OK frames carry the turn output). */
    payload?: string;
}
export interface SentinelErr {
    kind: "err";
    nonce: string;
    error: string;
}
export interface SentinelReq {
    kind: "req";
    nonce: string;
    /** decoded payload: "<kind>\x01<prompt>" */
    payload: string;
}
export type Sentinel = SentinelOk | SentinelErr | SentinelReq;
export declare function hexEncode(s: string): string;
export declare function hexDecode(hex: string): string;
/** Recognises a sentinel line; returns null if the line is not a sentinel. */
export declare function parseSentinelLine(line: string, prefix?: string): Sentinel | null;
export declare function stripReplNoise(raw: string, opts: {
    firstRead: boolean;
    sentLine?: string;
}): string;
/** Generates a random hexadecimal nonce of N bytes (default 4 => 8 chars). */
export declare function randomNonce(bytes?: number): string;
