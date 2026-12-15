// RF-80/RNF-28 (plan §4.4 option B): PYREPL bridge line protocol codec.
// The thin Python bridge owns the ZeroMQ sockets; it speaks ONE-line hex-framed
// frames over stdio with the TS host. Payloads are hex-encoded JSON — the same
// injection-safe, escaping-free rationale as the Lua sentinel (hexEncode).
import { hexDecode, hexEncode } from "./protocol.js";
// OK carries no payload; the value-bearing kinds carry a hex payload after the
// colon (mirrors protocol.ts parseSentinelLine alternation).
const TOKEN = String.raw `<<PYREPL:([0-9a-f]+):(OK|MSG|RET|REQ|ERR)(?::([0-9a-f]+))?>>`;
const BRIDGE_RE = new RegExp("^" + TOKEN + "$");
const BOOT_RE = /^<<PYREPL:BOOT:([0-9a-f]+)>>$/;
const NOTICE_RE = /^<<PYREPL:NOTICE:([0-9a-f]+)>>$/;
const PONG_RE = /^<<PYREPL:PONG>>$/;
/** Decode the hex payload between a prefix and the trailing ">>". */
export function decodePayload(line, prefix) {
    const body = line.slice(prefix.length);
    return hexDecode(body.endsWith(">>") ? body.slice(0, -2) : body);
}
/** Classify one bridge->host line; malformed lines degrade to {kind:"other"}. */
export function parseBridgeLine(line) {
    const trimmed = line.replace(/\r$/, "");
    const boot = BOOT_RE.exec(trimmed);
    if (boot) {
        try {
            return { kind: "boot", info: JSON.parse(hexDecode(boot[1])) };
        }
        catch {
            return { kind: "other", text: line };
        }
    }
    const notice = NOTICE_RE.exec(trimmed);
    if (notice) {
        try {
            return { kind: "notice", text: hexDecode(notice[1]) };
        }
        catch {
            return { kind: "other", text: line };
        }
    }
    if (PONG_RE.test(trimmed))
        return { kind: "pong" };
    const m = BRIDGE_RE.exec(trimmed);
    if (!m)
        return { kind: "other", text: line };
    const [, nonce, kind, payloadHex] = m;
    switch (kind) {
        case "OK":
            return { kind: "ok", nonce: nonce };
        case "MSG":
            try {
                return { kind: "msg", nonce: nonce, message: JSON.parse(hexDecode(payloadHex ?? "")) };
            }
            catch {
                return { kind: "other", text: line };
            }
        case "RET":
            return { kind: "ret", nonce: nonce, text: hexDecode(payloadHex ?? "") };
        case "REQ":
            return { kind: "req", nonce: nonce, payload: hexDecode(payloadHex ?? "") };
        case "ERR":
            return { kind: "err", nonce: nonce, error: hexDecode(payloadHex ?? "") };
        default:
            return { kind: "other", text: line };
    }
}
/** Host->bridge command frame: ONE physical line with a hex-JSON body. */
function buildCmd(op, extra) {
    const body = JSON.stringify({ op, ...extra });
    return `<<PYREPL:CMD:${hexEncode(body)}>>`;
}
export function buildCmdExecute(nonce, code) {
    return buildCmd("execute", { nonce, code });
}
export function buildCmdInterrupt() {
    return buildCmd("interrupt");
}
export function buildCmdShutdown() {
    return buildCmd("shutdown");
}
export function buildCmdPing() {
    return buildCmd("ping");
}
export function buildCmdKillKernel() {
    return buildCmd("kill_kernel");
}
/** RF-88 (M3e): feed the sub-LLM answer back to a kernel-side blocked llm_query. */
export function buildCmdResume(nonce, value) {
    return buildCmd("resume", { nonce, value });
}
