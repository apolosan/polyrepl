// src/mcp/frame-codec.ts
//
// RF-CONF-08: NDJSON framing for the MCP Unix-socket channel.
//
// One JSON document per line, UTF-8, no embedded newline. That is the SAME framing the
// MCP stdio transport uses (spec 2025-06-18), so the interpreter side is trivial and the
// wire can be debugged with `nc`/`cat`. The codec is pure: it owns the only tricky part
// (partial reads, oversize frames, malformed lines) and nothing else.

export const MAX_FRAME_BYTES = 1024 * 1024;

export type FrameKind = "mcp_servers" | "mcp_tools" | "mcp_call";
export const FRAME_KINDS: readonly FrameKind[] = ["mcp_servers", "mcp_tools", "mcp_call"];

/** RF-CONF-10: the turn budget travels with the request so the broker can enforce it. */
export interface FrameTurn {
  id: string;
  dir: string;
}

export interface FrameRequest {
  id: number;
  token: string;
  kind: FrameKind;
  server?: string;
  tool?: string;
  args?: Record<string, unknown>;
  turn?: FrameTurn;
}

export interface FrameResponse {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
  error_class?: string;
}

export type FrameCodecErrorCode = "oversize" | "malformed";

export class FrameCodecError extends Error {
  readonly code: FrameCodecErrorCode;
  constructor(code: FrameCodecErrorCode, message: string) {
    super(message);
    this.name = "FrameCodecError";
    this.code = code;
  }
}

/** Serialize one frame. Throws `oversize` instead of emitting an unusable line. */
export function encodeFrame(value: unknown, maxBytes: number = MAX_FRAME_BYTES): string {
  const line = JSON.stringify(value);
  if (typeof line !== "string") throw new FrameCodecError("malformed", "value is not JSON-serializable");
  if (Buffer.byteLength(line) > maxBytes) {
    throw new FrameCodecError("oversize", `frame exceeds ${maxBytes} bytes`);
  }
  return line + "\n";
}

export function encodeResponse(response: FrameResponse): string {
  return encodeFrame(response);
}

export type ParsedRequest =
  | { ok: true; request: FrameRequest }
  | { ok: false; error: string };

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/** RF-CONF-08b: validate a decoded frame before it reaches the manager. */
export function parseRequest(value: unknown): ParsedRequest {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "frame must be a JSON object" };
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "number" || !Number.isFinite(raw.id)) return { ok: false, error: "id must be a number" };
  if (!nonEmptyString(raw.token)) return { ok: false, error: "token is required" };
  if (!nonEmptyString(raw.kind) || !FRAME_KINDS.includes(raw.kind as FrameKind)) {
    return { ok: false, error: `kind must be one of ${FRAME_KINDS.join(", ")}` };
  }
  const kind = raw.kind as FrameKind;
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
    const turn = raw.turn as Record<string, unknown> | null;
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
      ...(raw.args !== undefined ? { args: raw.args as Record<string, unknown> } : {}),
      ...(raw.turn !== undefined ? { turn: raw.turn as FrameTurn } : {}),
    },
  };
}

export interface DecodeError {
  code: FrameCodecErrorCode;
  message: string;
}

export interface DecodeOutcome {
  frames: unknown[];
  errors: DecodeError[];
}

/**
 * Stateful line splitter. `push` accepts any chunking (a frame may arrive byte by byte or
 * three frames at once) and never throws: protocol problems come back as `errors` so the
 * server can answer the client instead of dropping the connection silently.
 */
export class NdjsonDecoder {
  private buffer = "";
  private readonly maxBytes: number;

  constructor(maxBytes: number = MAX_FRAME_BYTES) {
    this.maxBytes = maxBytes;
  }

  get pendingBytes(): number {
    return this.buffer.length;
  }

  reset(): void {
    this.buffer = "";
  }

  push(chunk: string): DecodeOutcome {
    const frames: unknown[] = [];
    const errors: DecodeError[] = [];
    this.buffer += chunk;
    for (;;) {
      const newline = this.buffer.indexOf("\n");
      if (newline < 0) break;
      let line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (line.trim().length === 0) continue;
      if (Buffer.byteLength(line) > this.maxBytes) {
        errors.push({ code: "oversize", message: `frame exceeds ${this.maxBytes} bytes` });
        continue;
      }
      try {
        frames.push(JSON.parse(line));
      } catch (err) {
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
