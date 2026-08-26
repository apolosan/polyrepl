// RF-01: canal de protocolo entre host TS e o subprocesso Lua em modo -i.
// Sentinel por turno + payloads hex-encoded + remoção de ruído (banner/prompt).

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
  /** payload decodificado: "<kind>\x01<prompt>" */
  payload: string;
}
export type Sentinel = SentinelOk | SentinelErr | SentinelReq;

const SENTINEL_RE = /^<<LUAREPL:([0-9a-f]+):(OK|ERR:([0-9a-f]*)|REQ:([0-9a-f]*))>>$/

export function hexEncode(s: string): string {
  return Buffer.from(s, "utf8").toString("hex");
}

export function hexDecode(hex: string): string {
  return Buffer.from(hex, "hex").toString("utf8");
}

/** Reconhece uma linha-sentinel; retorna null se a linha não for sentinel. */
export function parseSentinelLine(line: string): Sentinel | null {
  const trimmed = line.replace(/\r$/, "");
  const m = SENTINEL_RE.exec(trimmed);
  if (!m) return null;
  const [, nonce, kind, payload] = m;
  if (kind === "OK") return { kind: "ok", nonce: nonce! };
  if ((kind ?? "").startsWith("REQ")) return { kind: "req", nonce: nonce!, payload: hexDecode(m[4] ?? "") };
  return { kind: "err", nonce: nonce!, error: hexDecode(payload ?? "") };
}

/**
 * Remove ruído do REPL: banner de abertura (primeira leitura) e prefixos de
 * prompt "> " exatos no início do fluxo. Nunca altera conteúdo interno
 * (ex.: "x > y" permanece intacto).
 */
export function stripReplNoise(raw: string, opts: { firstRead: boolean }): string {
  let out = raw;
  if (opts.firstRead) {
    // banner do interpretador puro: "Lua 5.5.1  Copyright (C) ..."
    out = out.replace(/^Lua \d+\.\d+[^\n]*\n/, "");
  }
  // sequência exata de prompts no início ("> " repetido)
  out = out.replace(/^(?:> )+/, "");
  return out;
}

/** Gera um nonce hexadecimal aleatório de N bytes (default 4 => 8 chars). */
export function randomNonce(bytes = 4): string {
  const buf = Buffer.alloc(bytes);
  for (let i = 0; i < bytes; i++) buf[i] = Math.floor(Math.random() * 256);
  return buf.toString("hex");
}
