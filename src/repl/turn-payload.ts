// RF-1102: the turn payload seam shared by the six backends.
//
// A polyrepl turn carries ONE payload:
//   { kind: "code", code }                    — the model sent a script (default mode)
//   { kind: "tool", tool: ToolTurn }          — the model sent a tool call (tool-call payload)
//
// The grammar for a tool call (RF-1102):
//   @tool <name> {"arg":value}                — canonical, self-delimiting first line
//   {"tool":"<name>","args":{...}}            — accepted JSON fallback
//
// The payload is produced by the consolidated `polyrepl` tool (which owns the nested
// call) and consumed by the backends, so the envelope keeps the very same shape in
// both modes: only `[INPUT]`/`[OUTPUT]` change.
import type { TurnResult } from "./session.js";

/** A parsed tool call: the target name and its arguments. */
export interface ToolCallSpec {
  tool: string;
  args: Record<string, unknown>;
}

/** A tool call that has already been executed by the host. */
export interface ToolTurn {
  /** Tool name as registered in the host. */
  tool: string;
  /** JSON text of the arguments (for the journal). */
  argsJson: string;
  /** pi-style rendering of the call — this is what `[INPUT]` shows. */
  inputText: string;
  /** The tool's text output — this is what `[OUTPUT]` shows. */
  outputText: string;
  /** Whether the host reported the tool call as failed. */
  isError: boolean;
  /** Wall-clock duration of the nested call. */
  durationMs: number;
}

export type TurnPayload =
  | { kind: "code"; code: string }
  | { kind: "tool"; tool: ToolTurn };

/** Prefix that marks the canonical tool-call form. */
export const TOOL_CALL_PREFIX = "@tool";

/** Above this length the single-line call form is replaced by a JSON body. */
const MAX_SINGLE_LINE = 200;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parse a tool call. Returns `null` for anything that is not a tool call — the MODE
 * decides the payload type (a script in tool-call payload mode is an error, never a tool call).
 */
export function parseToolCall(code: string): ToolCallSpec | null {
  const text = String(code ?? "").trim();
  if (text === "") return null;

  if (text.startsWith(TOOL_CALL_PREFIX)) {
    const rest = text.slice(TOOL_CALL_PREFIX.length).trim();
    if (rest === "") return null;
    const space = rest.search(/\s/);
    const name = space === -1 ? rest : rest.slice(0, space);
    if (!/^[A-Za-z0-9_.:-]+$/.test(name)) return null;
    const argsText = space === -1 ? "" : rest.slice(space).trim();
    if (argsText === "") return { tool: name, args: {} };
    let parsedArgs: unknown;
    try {
      parsedArgs = JSON.parse(argsText);
    } catch {
      return null;
    }
    if (!isPlainObject(parsedArgs)) return null;
    return { tool: name, args: parsedArgs };
  }

  if (!text.startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  const tool = parsed.tool;
  if (typeof tool !== "string" || tool === "") return null;
  const rawArgs = parsed.args;
  if (rawArgs === undefined || rawArgs === null) return { tool, args: {} };
  if (!isPlainObject(rawArgs)) return null;
  return { tool, args: rawArgs };
}

/**
 * Render a tool call the way pi renders a call: `name(arg=value, …)`. Long argument
 * lists fall back to a JSON body so the rendered call stays readable.
 */
export function renderToolCall(tool: string, args: unknown): string {
  const obj = isPlainObject(args) ? args : {};
  const entries = Object.entries(obj);
  if (entries.length === 0) return `${tool}()`;
  const single = `${tool}(${entries.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(", ")})`;
  if (single.length <= MAX_SINGLE_LINE) return single;
  return `${tool}(${JSON.stringify(obj)})`;
}

export interface ToolTurnResultOptions {
  /**
   * RF-ANY-18b: render the failure text ONCE. The shell backend already does this
   * (it feeds the tool text as `output` and keeps `error` empty); the other five
   * backends went through this helper with `error === outputText`, so
   * `buildToolText` emitted `TEXT\n[DUMP][ERROR] TEXT` — the same text twice, plus
   * a misleading trailer. Opted in at the envelope build sites only, so the
   * default shape (both channels carrying the text) stays the pinned helper
   * contract of RF-1102e.
   */
  singleRender?: boolean;
}

/**
 * Adapt an executed tool call to the session's `TurnResult` union, so every consumer
 * downstream (truncation, journal, reflection, envelope) keeps working unchanged.
 */
export function toolTurnResult(turn: ToolTurn, opts: ToolTurnResultOptions = {}): TurnResult {
  if (turn.isError) {
    const failureText = turn.outputText !== "" ? turn.outputText : `tool ${turn.tool} failed`;
    if (opts.singleRender === true) {
      // The text IS the output: an empty error channel is what stops buildToolText
      // from appending it a second time behind [DUMP][ERROR].
      return { ok: false, output: failureText, error: "" };
    }
    return {
      ok: false,
      error: failureText,
      output: turn.outputText,
    };
  }
  return { ok: true, output: turn.outputText, returns: [] };
}

/**
 * Read the payload a backend received. The consolidated tool attaches the executed
 * tool call under `__toolTurn`; everything else is a code payload.
 */
export function readTurnPayload(params: unknown): TurnPayload {
  const p = (params ?? {}) as { code?: unknown; __toolTurn?: unknown };
  const attached = p.__toolTurn;
  if (attached && typeof attached === "object") {
    const turn = attached as ToolTurn;
    if (typeof turn.tool === "string" && typeof turn.inputText === "string") {
      return { kind: "tool", tool: turn };
    }
  }
  return { kind: "code", code: typeof p.code === "string" ? p.code : "" };
}
