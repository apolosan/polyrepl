// RF-80/RNF-28 (plan §4.4 option B): PYREPL bridge line protocol codec.
// The thin Python bridge owns the ZeroMQ sockets; it speaks ONE-line hex-framed
// frames over stdio with the TS host. Payloads are hex-encoded JSON — the same
// injection-safe, escaping-free rationale as the Lua sentinel (hexEncode).
import { hexDecode, hexEncode } from "./protocol.js";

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
export type BridgeLine =
  | { kind: "boot"; info: BootInfo }
  | { kind: "msg"; nonce: string; message: JupyterWireMessage }
  | { kind: "ret"; nonce: string; text: string }
  | { kind: "req"; nonce: string; payload: string }
  | { kind: "ok"; nonce: string }
  | { kind: "err"; nonce: string; error: string }
  | { kind: "notice"; text: string }
  | { kind: "pong" }
  | { kind: "other"; text: string };

// OK carries no payload; the value-bearing kinds carry a hex payload after the
// colon (mirrors protocol.ts parseSentinelLine alternation).
const TOKEN = String.raw`<<PYREPL:([0-9a-f]+):(OK|MSG|RET|REQ|ERR)(?::([0-9a-f]+))?>>`;
const BRIDGE_RE = new RegExp("^" + TOKEN + "$");
const BOOT_RE = /^<<PYREPL:BOOT:([0-9a-f]+)>>$/;
const NOTICE_RE = /^<<PYREPL:NOTICE:([0-9a-f]+)>>$/;
const PONG_RE = /^<<PYREPL:PONG>>$/;

/** Decode the hex payload between a prefix and the trailing ">>". */
export function decodePayload(line: string, prefix: string): string {
  const body = line.slice(prefix.length);
  return hexDecode(body.endsWith(">>") ? body.slice(0, -2) : body);
}

/** Classify one bridge->host line; malformed lines degrade to {kind:"other"}. */
export function parseBridgeLine(line: string): BridgeLine {
  const trimmed = line.replace(/\r$/, "");
  const boot = BOOT_RE.exec(trimmed);
  if (boot) {
    try {
      return { kind: "boot", info: JSON.parse(hexDecode(boot[1]!)) as BootInfo };
    } catch {
      return { kind: "other", text: line };
    }
  }
  const notice = NOTICE_RE.exec(trimmed);
  if (notice) {
    try {
      return { kind: "notice", text: hexDecode(notice[1]!) };
    } catch {
      return { kind: "other", text: line };
    }
  }
  if (PONG_RE.test(trimmed)) return { kind: "pong" };
  const m = BRIDGE_RE.exec(trimmed);
  if (!m) return { kind: "other", text: line };
  const [, nonce, kind, payloadHex] = m;
  switch (kind) {
    case "OK":
      return { kind: "ok", nonce: nonce! };
    case "MSG":
      try {
        return { kind: "msg", nonce: nonce!, message: JSON.parse(hexDecode(payloadHex ?? "")) as JupyterWireMessage };
      } catch {
        return { kind: "other", text: line };
      }
    case "RET":
      return { kind: "ret", nonce: nonce!, text: hexDecode(payloadHex ?? "") };
    case "REQ":
      return { kind: "req", nonce: nonce!, payload: hexDecode(payloadHex ?? "") };
    case "ERR":
      return { kind: "err", nonce: nonce!, error: hexDecode(payloadHex ?? "") };
    default:
      return { kind: "other", text: line };
  }
}

/** Host->bridge command frame: ONE physical line with a hex-JSON body. */
export function buildCmd(op: string, extra?: Record<string, unknown>): string {
  const body = JSON.stringify({ op, ...extra });
  return `<<PYREPL:CMD:${hexEncode(body)}>>`;
}
export function buildCmdExecute(nonce: string, code: string): string {
  return buildCmd("execute", { nonce, code });
}
export function buildCmdInterrupt(): string {
  return buildCmd("interrupt");
}
export function buildCmdShutdown(): string {
  return buildCmd("shutdown");
}
export function buildCmdPing(): string {
  return buildCmd("ping");
}
export function buildCmdKillKernel(): string {
  return buildCmd("kill_kernel");
}
/** RF-88 (M3e): feed the sub-LLM answer back to a kernel-side blocked llm_query. */
export function buildCmdResume(nonce: string, value: string): string {
  return buildCmd("resume", { nonce, value });
}

