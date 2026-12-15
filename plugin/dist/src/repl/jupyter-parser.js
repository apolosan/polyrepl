const SYNTAX_ENAMES = new Set(["SyntaxError", "IndentationError", "TabError"]);
export function classifyError(ename) {
    return SYNTAX_ENAMES.has(ename) ? "[SYNTAX]" : "[RUNTIME]";
}
function textOf(content) {
    const data = content.data;
    if (data && typeof data === "object" && !Array.isArray(data)) {
        const tp = data["text/plain"];
        if (typeof tp === "string")
            return tp;
    }
    return undefined;
}
export function classifyMessage(msg) {
    const content = msg.content ?? {};
    switch (msg.msg_type) {
        case "stream": {
            const name = content.name;
            const text = typeof content.text === "string" ? content.text : "";
            if (name === "stdout" || name === "stderr")
                return { kind: "stream", stream: name, text };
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
                traceback: Array.isArray(content.traceback) ? content.traceback : [],
            };
        case "status":
            return { kind: "status", state: typeof content.execution_state === "string" ? content.execution_state : "" };
        default:
            return { kind: "other" };
    }
}
/** Render collected events in arrival order. Stream/result/display text joins
 *  verbatim; the first error message produces the failure (classification +
 *  native traceback). Status/other never render. */
export function renderTurn(events) {
    const parts = [];
    let err;
    for (const ev of events) {
        if (ev.kind === "error") {
            if (!err)
                err = ev;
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
