// RF-01: protocol channel between the TS host and the Lua subprocess in -i mode.
// One sentinel per turn + hex-encoded payloads + noise stripping (banner/prompt).

export interface SentinelOk {
  kind: "ok";
  nonce: string;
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

/**
 * RF-01 sentinel regex — the prefix parameter lets the PYREPL bridge
 * protocol (M3b) reuse the same framing with its own token.
 */
function sentinelRe(prefix: string): RegExp {
  return new RegExp(`^<<${prefix}:([0-9a-f]+):(OK|ERR:([0-9a-f]*)|REQ:([0-9a-f]*))>>$`);
}
const SENTINEL_RE = sentinelRe("LUAREPL");

export function hexEncode(s: string): string {
  return Buffer.from(s, "utf8").toString("hex");
}

export function hexDecode(hex: string): string {
  return Buffer.from(hex, "hex").toString("utf8");
}

/** Recognises a sentinel line; returns null if the line is not a sentinel. */
export function parseSentinelLine(line: string, prefix = "LUAREPL"): Sentinel | null {
  const trimmed = line.replace(/\r$/, "");
  const m = sentinelRe(prefix).exec(trimmed);
  if (!m) return null;
  const [, nonce, kind, payload] = m;
  if (kind === "OK") return { kind: "ok", nonce: nonce! };
  if ((kind ?? "").startsWith("REQ")) return { kind: "req", nonce: nonce!, payload: hexDecode(m[4] ?? "") };
  return { kind: "err", nonce: nonce!, error: hexDecode(payload ?? "") };
}

/**
 * Strip REPL noise: opening banner (first read only) and exact "> " prompt
 * prefixes at the start of the stream. Never mutates payload content
 * (e.g. "x > y" stays intact).
 */
export function stripReplNoise(raw: string, opts: { firstRead: boolean }): string {
  let out = raw;
  if (opts.firstRead) {
    // Pure interpreter banner: "Lua 5.5.1  Copyright (C) ..."
    out = out.replace(/^Lua \d+\.\d+[^\n]*\n/, "");
  }
  // Exact prompt sequence at the start ("> " repeated)
  out = out.replace(/^(?:> )+/, "");
  return out;
}

/** Generates a random hexadecimal nonce of N bytes (default 4 => 8 chars). */
export function randomNonce(bytes = 4): string {
  const buf = Buffer.alloc(bytes);
  for (let i = 0; i < bytes; i++) buf[i] = Math.floor(Math.random() * 256);
  return buf.toString("hex");
}

