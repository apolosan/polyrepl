// src/mcp/frame-codec.ts
//
// RF-CONF-08: NDJSON framing for the MCP Unix-socket channel.
//
// One JSON document per line, UTF-8, no embedded newline. That is the SAME framing the
// MCP stdio transport uses (spec 2025-06-18), so the interpreter side is trivial and the
// wire can be debugged with `nc`/`cat`. The codec is pure: it owns the only tricky part
// (partial reads, oversize frames, malformed lines) and nothing else.
export const MAX_FRAME_BYTES = 1024 * 1024;
const FRAME_KINDS = ["mcp_servers", "mcp_tools", "mcp_call"];
export class FrameCodecError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = "FrameCodecError";
        this.code = code;
    }
}
/** Serialize one frame. Throws `oversize` instead of emitting an unusable line. */
export function encodeFrame(value, maxBytes = MAX_FRAME_BYTES) {
    const line = JSON.stringify(value);
    if (typeof line !== "string")
        throw new FrameCodecError("malformed", "value is not JSON-serializable");
    if (Buffer.byteLength(line) > maxBytes) {
        throw new FrameCodecError("oversize", `frame exceeds ${maxBytes} bytes`);
    }
    return line + "\n";
}
export function encodeResponse(response) {
    return encodeFrame(response);
}
function nonEmptyString(value) {
    return typeof value === "string" && value.length > 0;
}
/** RF-CONF-08b: validate a decoded frame before it reaches the manager. */
export function parseRequest(value) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return { ok: false, error: "frame must be a JSON object" };
    }
    const raw = value;
    if (typeof raw.id !== "number" || !Number.isFinite(raw.id))
        return { ok: false, error: "id must be a number" };
    if (!nonEmptyString(raw.token))
        return { ok: false, error: "token is required" };
    if (!nonEmptyString(raw.kind) || !FRAME_KINDS.includes(raw.kind)) {
        return { ok: false, error: `kind must be one of ${FRAME_KINDS.join(", ")}` };
    }
    const kind = raw.kind;
    if (kind === "mcp_call" && (!nonEmptyString(raw.server) || !nonEmptyString(raw.tool))) {
        return { ok: false, error: "mcp_call requires server and tool" };
    }
    if (kind === "mcp_tools" && !nonEmptyString(raw.server)) {
        return { ok: false, error: "mcp_tools requires server" };
    }
    if (raw.args !== undefined && (raw.args === null || typeof raw.args !== "object" || Array.isArray(raw.args))) {
        return { ok: false, error: "args must be a JSON object" };
    }
    // A half-declared turn would silently disable the budget: reject it.
    if (raw.turn !== undefined) {
        const turn = raw.turn;
        if (!turn || typeof turn !== "object" || !nonEmptyString(turn.id) || !nonEmptyString(turn.dir)) {
            return { ok: false, error: "turn requires id and dir" };
        }
    }
    return {
        ok: true,
        request: {
            id: raw.id,
            token: raw.token,
            kind,
            ...(nonEmptyString(raw.server) ? { server: raw.server } : {}),
            ...(nonEmptyString(raw.tool) ? { tool: raw.tool } : {}),
            ...(raw.args !== undefined ? { args: raw.args } : {}),
            ...(raw.turn !== undefined ? { turn: raw.turn } : {}),
        },
    };
}
/**
 * Stateful line splitter. `push` accepts any chunking (a frame may arrive byte by byte or
 * three frames at once) and never throws: protocol problems come back as `errors` so the
 * server can answer the client instead of dropping the connection silently.
 */
export class NdjsonDecoder {
    buffer = "";
    maxBytes;
    constructor(maxBytes = MAX_FRAME_BYTES) {
        this.maxBytes = maxBytes;
    }
    get pendingBytes() {
        return this.buffer.length;
    }
    reset() {
        this.buffer = "";
    }
    push(chunk) {
        const frames = [];
        const errors = [];
        this.buffer += chunk;
        for (;;) {
            const newline = this.buffer.indexOf("\n");
            if (newline < 0)
                break;
            let line = this.buffer.slice(0, newline);
            this.buffer = this.buffer.slice(newline + 1);
            if (line.endsWith("\r"))
                line = line.slice(0, -1);
            if (line.trim().length === 0)
                continue;
            if (Buffer.byteLength(line) > this.maxBytes) {
                errors.push({ code: "oversize", message: `frame exceeds ${this.maxBytes} bytes` });
                continue;
            }
            try {
                frames.push(JSON.parse(line));
            }
            catch (err) {
                errors.push({ code: "malformed", message: err instanceof Error ? err.message : "invalid JSON" });
            }
        }
        // A partial line that already exceeds the cap can never become valid.
        if (Buffer.byteLength(this.buffer) > this.maxBytes) {
            errors.push({ code: "oversize", message: `frame exceeds ${this.maxBytes} bytes` });
            this.buffer = "";
        }
        return { frames, errors };
    }
}
