// RF-1102: the tool-call grammar and the payload seam shared by the six backends.
//
// RED-first (AGENTS.md Restriction 2): written before `src/repl/turn-payload.ts`.
//
// Grammar (prefix form is canonical, pure JSON is the accepted fallback):
//   @tool <name> {"k":"v"}        — self-delimiting first line
//   {"tool":"<name>","args":{...}} — JSON fallback
// A script is NEVER a tool call: the mode decides the payload type (D4).
import { describe, expect, it } from "vitest";
import { parseToolCall, readTurnPayload, renderToolCall, toolTurnResult, } from "../../src/repl/turn-payload.js";
const turn = (over = {}) => ({
    tool: "fake_tool",
    argsJson: "{}",
    inputText: 'fake_tool()',
    outputText: "TOOL-OUTPUT",
    isError: false,
    durationMs: 1,
    ...over,
});
describe("RF-1102a: prefix-form tool call parsing", () => {
    it("parses the tool name and the JSON arguments", () => {
        const spec = parseToolCall('@tool rea_inspect_binary {"path":"/tmp/a.bin"}');
        expect(spec).toEqual({ tool: "rea_inspect_binary", args: { path: "/tmp/a.bin" } });
    });
    it("defaults the arguments to an empty object when none are given", () => {
        expect(parseToolCall("@tool list_files")).toEqual({ tool: "list_files", args: {} });
    });
    it("ignores surrounding whitespace and a trailing newline", () => {
        expect(parseToolCall('  @tool ping {"n":1}  \n')).toEqual({ tool: "ping", args: { n: 1 } });
    });
    it("keeps string arguments verbatim, including unicode and quotes", () => {
        const spec = parseToolCall('@tool echo {"text":"a\\"b ç"}');
        expect(spec?.args).toEqual({ text: 'a"b ç' });
    });
});
describe("RF-1102b: JSON-form tool call parsing", () => {
    it("parses the JSON fallback form", () => {
        expect(parseToolCall('{"tool":"read","args":{"path":"a.ts"}}')).toEqual({
            tool: "read",
            args: { path: "a.ts" },
        });
    });
    it("defaults missing args to an empty object", () => {
        expect(parseToolCall('{"tool":"read"}')).toEqual({ tool: "read", args: {} });
    });
});
describe("RF-1102c: anything that is not a tool call is rejected", () => {
    it("rejects a plain script", () => {
        expect(parseToolCall("print('hello')")).toBeNull();
    });
    it("rejects a JSON array", () => {
        expect(parseToolCall('["tool","read"]')).toBeNull();
    });
    it("rejects a JSON scalar", () => {
        expect(parseToolCall("42")).toBeNull();
    });
    it("rejects a JSON object without a tool field", () => {
        expect(parseToolCall('{"args":{"path":"a.ts"}}')).toBeNull();
    });
    it("rejects a non-string tool field", () => {
        expect(parseToolCall('{"tool":123}')).toBeNull();
    });
    it("rejects malformed JSON arguments in the prefix form", () => {
        expect(parseToolCall("@tool read {not json}")).toBeNull();
    });
    it("rejects non-object arguments", () => {
        expect(parseToolCall('{"tool":"read","args":[1,2]}')).toBeNull();
    });
    it("rejects an empty payload", () => {
        expect(parseToolCall("")).toBeNull();
    });
});
describe("RF-1102d: pi-style call rendering", () => {
    it("renders a no-argument call", () => {
        expect(renderToolCall("list_files", {})).toBe("list_files()");
    });
    it("renders arguments as JSON values", () => {
        expect(renderToolCall("read", { path: "a.ts", limit: 20 })).toBe('read(path="a.ts", limit=20)');
    });
    it("falls back to a JSON body when the single-line form would be unreadable", () => {
        const args = { text: "x".repeat(400) };
        const rendered = renderToolCall("write", args);
        expect(rendered.startsWith("write(")).toBe(true);
        expect(rendered.length).toBeLessThan(rendered.length + 1);
        expect(rendered).toContain("xxx");
    });
});
describe("RF-1102e: the tool result is adapted to the session TurnResult union", () => {
    it("maps a successful call to an ok TurnResult carrying the tool output", () => {
        const result = toolTurnResult(turn({ outputText: "hello" }));
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.output).toBe("hello");
            expect(result.returns).toEqual([]);
        }
    });
    it("maps a failed call to an error TurnResult", () => {
        const result = toolTurnResult(turn({ isError: true, outputText: "boom" }));
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error).toBe("boom");
            expect(result.output).toBe("boom");
        }
    });
});
describe("RF-1102f: the payload seam prefers an attached tool turn over the code", () => {
    it("returns the code payload when no tool turn is attached", () => {
        expect(readTurnPayload({ code: "print(1)" })).toEqual({ kind: "code", code: "print(1)" });
    });
    it("returns the tool payload when a tool turn is attached", () => {
        const payload = readTurnPayload({ code: "", __toolTurn: turn() });
        expect(payload.kind).toBe("tool");
        if (payload.kind === "tool")
            expect(payload.tool.tool).toBe("fake_tool");
    });
    it("treats a missing params object as an empty code payload", () => {
        expect(readTurnPayload(undefined)).toEqual({ kind: "code", code: "" });
    });
});
