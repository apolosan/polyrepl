// RF-84/RF-85 (plan §4.3/§8): classify raw kernel iopub messages into turn
// events and render a turn's output in stream order. The bridge forwards the
// raw Jupyter messages; classification happens HERE (host-side) so the parser
// stays unit-testable against canned wire fixtures.
export interface JupyterMessage {
  msg_type: string;
  content: Record<string, unknown>;
  header?: Record<string, unknown> | null;
  parent_header?: Record<string, unknown> | null;
  metadata?: unknown;
}
export type TurnEventKind = "stream" | "execute_result" | "display_data" | "error" | "status" | "other";
export interface TurnEvent {
  kind: TurnEventKind;
  stream?: "stdout" | "stderr";
  text?: string;
  ename?: string;
  evalue?: string;
  traceback?: string[];
  state?: string;
}
export type ErrorClass = "[SYNTAX]" | "[RUNTIME]";
const SYNTAX_ENAMES = new Set(["SyntaxError", "IndentationError", "TabError"]);
export function classifyError(ename: string): ErrorClass {
  return SYNTAX_ENAMES.has(ename) ? "[SYNTAX]" : "[RUNTIME]";
}
function textOf(content: Record<string, unknown>): string | undefined {
  const data = content.data;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const tp = (data as Record<string, unknown>)["text/plain"];
    if (typeof tp === "string") return tp;
  }
  return undefined;
}
export function classifyMessage(msg: JupyterMessage): TurnEvent {
  const content = msg.content ?? {};
  switch (msg.msg_type) {
    case "stream": {
      const name = content.name;
      const text = typeof content.text === "string" ? content.text : "";
      if (name === "stdout" || name === "stderr") return { kind: "stream", stream: name, text };
      return { kind: "other" };
    }
    case "execute_result":
      return { kind: "execute_result", text: textOf(content) ?? "" };
    case "display_data":
      return { kind: "display_data", text: textOf(content) ?? "" };
    case "error":
      return {
        kind: "error",
        ename: typeof content.ename === "string" ? content.ename : "Error",
        evalue: typeof content.evalue === "string" ? content.evalue : "",
        traceback: Array.isArray(content.traceback) ? (content.traceback as string[]) : [],
      };
    case "status":
      return { kind: "status", state: typeof content.execution_state === "string" ? content.execution_state : "" };
    default:
      return { kind: "other" };
  }
}
export interface TurnRender {
  output: string;
  ok: boolean;
  error?: string;
  classification?: ErrorClass;
}
/** Render collected events in arrival order. Stream/result/display text joins
 *  verbatim; the first error message produces the failure (classification +
 *  native traceback). Status/other never render. */
export function renderTurn(events: TurnEvent[]): TurnRender {
  const parts: string[] = [];
  let err: TurnEvent | undefined;
  for (const ev of events) {
    if (ev.kind === "error") {
      if (!err) err = ev;
      continue;
    }
    if ((ev.kind === "stream" || ev.kind === "execute_result" || ev.kind === "display_data") && ev.text) {
      parts.push(ev.text);
    }
  }
  const output = parts.join("");
  if (err) {
    const cls = classifyError(err.ename ?? "");
    const line = `${cls} ${err.ename ?? "Error"}: ${err.evalue ?? ""}`;
    const tb = (err.traceback ?? []).join("\n");
    return { output, ok: false, classification: cls, error: tb ? `${line}\n${tb}` : line };
  }
  return { output, ok: true };
}
