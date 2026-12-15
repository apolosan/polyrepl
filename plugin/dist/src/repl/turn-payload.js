/** Prefix that marks the canonical tool-call form. */
const TOOL_CALL_PREFIX = "@tool";
/** Above this length the single-line call form is replaced by a JSON body. */
const MAX_SINGLE_LINE = 200;
function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
/**
 * Parse a tool call. Returns `null` for anything that is not a tool call — the MODE
 * decides the payload type (a script in tool-call payload mode is an error, never a tool call).
 */
export function parseToolCall(code) {
    const text = String(code ?? "").trim();
    if (text === "")
        return null;
    if (text.startsWith(TOOL_CALL_PREFIX)) {
        const rest = text.slice(TOOL_CALL_PREFIX.length).trim();
        if (rest === "")
            return null;
        const space = rest.search(/\s/);
        const name = space === -1 ? rest : rest.slice(0, space);
        if (!/^[A-Za-z0-9_.:-]+$/.test(name))
            return null;
        const argsText = space === -1 ? "" : rest.slice(space).trim();
        if (argsText === "")
            return { tool: name, args: {} };
        let parsedArgs;
        try {
            parsedArgs = JSON.parse(argsText);
        }
        catch {
            return null;
        }
        if (!isPlainObject(parsedArgs))
            return null;
        return { tool: name, args: parsedArgs };
    }
    if (!text.startsWith("{"))
        return null;
    let parsed;
    try {
        parsed = JSON.parse(text);
    }
    catch {
        return null;
    }
    if (!isPlainObject(parsed))
        return null;
    const tool = parsed.tool;
    if (typeof tool !== "string" || tool === "")
        return null;
    const rawArgs = parsed.args;
    if (rawArgs === undefined || rawArgs === null)
        return { tool, args: {} };
    if (!isPlainObject(rawArgs))
        return null;
    return { tool, args: rawArgs };
}
/**
 * Render a tool call the way pi renders a call: `name(arg=value, …)`. Long argument
 * lists fall back to a JSON body so the rendered call stays readable.
 */
export function renderToolCall(tool, args) {
    const obj = isPlainObject(args) ? args : {};
    const entries = Object.entries(obj);
    if (entries.length === 0)
        return `${tool}()`;
    const single = `${tool}(${entries.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(", ")})`;
    if (single.length <= MAX_SINGLE_LINE)
        return single;
    return `${tool}(${JSON.stringify(obj)})`;
}
/**
 * Adapt an executed tool call to the session's `TurnResult` union, so every consumer
 * downstream (truncation, journal, reflection, envelope) keeps working unchanged.
 */
export function toolTurnResult(turn, opts = {}) {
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
export function readTurnPayload(params) {
    const p = (params ?? {});
    const attached = p.__toolTurn;
    if (attached && typeof attached === "object") {
        const turn = attached;
        if (typeof turn.tool === "string" && typeof turn.inputText === "string") {
            return { kind: "tool", tool: turn };
        }
    }
    return { kind: "code", code: typeof p.code === "string" ? p.code : "" };
}
