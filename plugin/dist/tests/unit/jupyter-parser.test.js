// RF-84/RF-85 (plan 4.3, 8): iopub message classification + turn rendering.
// Message shapes mirror ipykernel 7.3.0 (pins in src/python/requirements.txt).
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { classifyError, classifyMessage, renderTurn, } from "../../src/repl/jupyter-parser.js";
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", name), "utf8"));
const stream = (name, text) => ({
    msg_type: "stream",
    content: { name, text },
});
describe("iopub turn classifier (RF-84)", () => {
    it("RF-84: stream messages classify with their channel name", () => {
        expect(classifyMessage(stream("stdout", "x\n"))).toEqual({ kind: "stream", stream: "stdout", text: "x\n" });
        expect(classifyMessage(stream("stderr", "y\n"))).toEqual({ kind: "stream", stream: "stderr", text: "y\n" });
    });
    it("RF-84: execute_result renders from text/plain data", () => {
        const ev = classifyMessage({
            msg_type: "execute_result",
            content: { execution_count: 1, data: { "text/plain": "42" }, metadata: {} },
        });
        expect(ev).toEqual({ kind: "execute_result", text: "42" });
    });
    it("RF-84: display_data falls back to text/plain", () => {
        const ev = classifyMessage({
            msg_type: "display_data",
            content: { data: { "image/png": "iVBOR", "text/plain": "plot" }, metadata: {} },
        });
        expect(ev).toEqual({ kind: "display_data", text: "plot" });
    });
    it("RF-84: status messages expose the execution state and never render as output", () => {
        expect(classifyMessage({ msg_type: "status", content: { execution_state: "idle" } }))
            .toEqual({ kind: "status", state: "idle" });
        const rendered = renderTurn([{ kind: "status", state: "idle" }]);
        expect(rendered.output).toBe("");
        expect(rendered.ok).toBe(true);
    });
    it("RF-84: canned nominal turn keeps stdout/stderr interleaving and renders the result", () => {
        const events = fixture("iopub-turn-nominal.json").turn
            .map(classifyMessage)
            .filter((e) => e !== null);
        const rendered = renderTurn(events);
        expect(rendered.ok).toBe(true);
        expect(rendered.output).toBe("alpha\nwarn\nbeta\n42");
    });
    it("RNF-28: unknown msg types classify as 'other' and are dropped from output", () => {
        const ev = classifyMessage({ msg_type: "comm_open", content: { data: {} } });
        expect(ev).toEqual({ kind: "other" });
        const rendered = renderTurn([ev, { kind: "status", state: "idle" }]);
        expect(rendered.output).toBe("");
    });
});
describe("exception classification (RF-85)", () => {
    it("RF-85: syntax-family enames classify [SYNTAX]", () => {
        expect(classifyError("SyntaxError")).toBe("[SYNTAX]");
        expect(classifyError("IndentationError")).toBe("[SYNTAX]");
        expect(classifyError("TabError")).toBe("[SYNTAX]");
    });
    it("RF-85: any other ename classifies [RUNTIME]", () => {
        expect(classifyError("ValueError")).toBe("[RUNTIME]");
        expect(classifyError("ModuleNotFoundError")).toBe("[RUNTIME]");
        expect(classifyError("KeyboardInterrupt")).toBe("[RUNTIME]");
    });
    it("RF-85: canned error turn renders native traceback with classification and keeps prior stream text", () => {
        const events = fixture("iopub-turn-error.json").turn
            .map(classifyMessage)
            .filter((e) => e !== null);
        const rendered = renderTurn(events);
        expect(rendered.ok).toBe(false);
        expect(rendered.classification).toBe("[RUNTIME]");
        expect(rendered.output).toBe("before\n");
        expect(rendered.error).toContain("ValueError: boom");
        expect(rendered.error).toContain('File "<string>", line 1');
        expect(rendered.error.startsWith("[RUNTIME]")).toBe(true);
    });
    it("RF-85: empty turn (only idle) is ok with empty output", () => {
        const rendered = renderTurn([{ kind: "status", state: "idle" }]);
        expect(rendered.ok).toBe(true);
        expect(rendered.output).toBe("");
    });
});
