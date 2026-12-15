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
export declare function classifyError(ename: string): ErrorClass;
export declare function classifyMessage(msg: JupyterMessage): TurnEvent;
export interface TurnRender {
    output: string;
    ok: boolean;
    error?: string;
    classification?: ErrorClass;
}
/** Render collected events in arrival order. Stream/result/display text joins
 *  verbatim; the first error message produces the failure (classification +
 *  native traceback). Status/other never render. */
export declare function renderTurn(events: TurnEvent[]): TurnRender;
