// RF-01: protocol channel between the TS host and the Lua subprocess in -i mode.
// One sentinel per turn + hex-encoded payloads + noise stripping (banner/prompt).
//
// RF-WASM-01: the framing rules are ALSO implemented in the WebAssembly core
// (`crates/polyrepl-core/src/protocol.rs`). When the core is warm, this module
// dispatches into it; the TypeScript implementation below stays the executable
// SPECIFICATION and the fallback (RF-WASM-06). The two are proven equivalent
// by the golden corpus (tests/fixtures/wasm-core/corpus.json).
import { parseSentinelViaCoreSync, stripNoiseViaCoreSync } from "../wasm/sync-ops.js";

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

/**
 * RF-01 sentinel regex — the prefix parameter lets the PYREPL bridge
 * protocol (M3b) reuse the same framing with its own token.
 */
function sentinelRe(prefix: string): RegExp {
  // RF-795: OK may carry an optional hex payload (`OK:hex`, used by the JS bridge);
  // the payloadless `OK` shape (Lua/Python) keeps matching unchanged.
  return new RegExp(
    `^<<${prefix}:([0-9a-f]+):(OK(?::([0-9a-f]*))?|ERR:([0-9a-f]*)|REQ:([0-9a-f]*))>>$`,
  );
}
export function hexEncode(s: string): string {
  return Buffer.from(s, "utf8").toString("hex");
}

export function hexDecode(hex: string): string {
  return Buffer.from(hex, "hex").toString("utf8");
}

/** Recognises a sentinel line; returns null if the line is not a sentinel. */
export function parseSentinelLine(line: string, prefix = "LUAREPL"): Sentinel | null {
  // RF-WASM-11: total — a non-string line (a bootstrap artifact) is not a sentinel.
  if (typeof line !== "string") return null;
  // RF-WASM-01: the WASM core owns the framing rules when it is warm.
  const viaCore = parseSentinelViaCoreSync(line, prefix);
  if (viaCore !== null) {
    if (viaCore.kind === null) return null;
    return viaCore as Sentinel;
  }
  const trimmed = line.replace(/\r$/, "");
  const m = sentinelRe(prefix).exec(trimmed);
  if (!m) return null;
  const [, nonce, kind, okPayload, errPayload, reqPayload] = m;
  if ((kind ?? "").startsWith("OK")) {
    const ok: SentinelOk = { kind: "ok", nonce: nonce! };
    if (okPayload !== undefined) ok.payload = hexDecode(okPayload);
    return ok;
  }
  if ((kind ?? "").startsWith("REQ")) return { kind: "req", nonce: nonce!, payload: hexDecode(reqPayload ?? "") };
  return { kind: "err", nonce: nonce!, error: hexDecode(errPayload ?? "") };
}

/**
 * Strip REPL noise: opening banner (first read only), exact "> " prompt
 * prefixes at the start of the stream, and RNF-26 protocol FRAMES. Never mutates
 * payload content (e.g. "x > y" stays intact).
 *
 * RNF-26: a frame is framing, never user output. A stale frame — e.g. the JS
 * bridge sentinel of a turn that already resolved — used to survive in the
 * session leftover and render as the first line of [OUTPUT].
 */
const FRAME_LINE_RE =
  /^<<(?:LUAREPL|PYREPL|JSREPL)(?::[0-9a-f]+:(?:OK|ERR|REQ)(?::[0-9a-f]*)?>>|_RET>>[0-9a-f]*)$/;

export function stripReplNoise(raw: string, opts: { firstRead: boolean; sentLine?: string }): string {
  // RF-WASM-01: the WASM core owns the noise rules when it is warm.
  const viaCore = stripNoiseViaCoreSync(raw, opts);
  if (viaCore !== null) return viaCore;
  // CR is terminal control emitted by readline's line wrapping; the protocol is
  // LF-delimited, so normalizing it away is lossless and makes the echoed input
  // line comparable byte-for-byte with what was actually written.
  let out = raw.replace(/\r/g, "");
  if (opts.firstRead) {
    // Pure interpreter banner: "Lua 5.5.1  Copyright (C) ..."
    out = out.replace(/^Lua \d+\.\d+[^\n]*\n/, "");
  }
  // Exact prompt sequence at the start ("> " repeated) — the prompt precedes
  // the echoed input line in readline-backed REPLs.
  out = out.replace(/^(?:> )+/, "");
  // RF-ECHO: a readline-linked Lua REPL echoes the submitted physical line back
  // to stdout. The echo is framing, not program output: leaving it in polluted
  // [OUTPUT] and made the [CONTEXT] reader decode the chunk as a previous
  // context. The echo is exactly the FIRST physical line of the stream, and it
  // starts with the chunk we wrote — readline duplicates a character at every
  // wrap boundary, so byte-exact matching is impossible; the first 24 chars are
  // always before the first wrap (readline's pipe width is >= 80).
  const sent = opts.sentLine?.replace(/\r/g, "").replace(/\n+$/, "");
  if (sent && sent.length > 0) {
    const head = sent.slice(0, 24);
    const nl = out.indexOf("\n");
    const firstLine = nl >= 0 ? out.slice(0, nl) : out;
    if (firstLine.startsWith(head)) {
      out = nl >= 0 ? out.slice(nl + 1) : "";
    }
  }
  // Collapse a prompt-only line left behind by the echo removal.
  out = out.replace(/^(?:> )+\n/, "").replace(/^(?:> )+/, "");
  // RNF-26: line-exact frame removal — ordinary text containing "<<" survives.
  if (out.includes("<<")) {
    out = out
      .split("\n")
      .filter((line) => !FRAME_LINE_RE.test(line))
      .join("\n");
  }
  return out;
}

/** Generates a random hexadecimal nonce of N bytes (default 4 => 8 chars). */
export function randomNonce(bytes = 4): string {
  const buf = Buffer.alloc(bytes);
  for (let i = 0; i < bytes; i++) buf[i] = Math.floor(Math.random() * 256);
  return buf.toString("hex");
}

