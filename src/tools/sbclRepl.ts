// src/tools/sbclRepl.ts
// RF-LP-21..28: persistent SBCL REPL tool — routes through SbclReplSession
// which keeps a long-lived `sbcl --script` process open across tool calls.
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const sbclReplTool = {
  name: "sbclRepl",
  label: "SBCL REPL",
  description: "Execute Common Lisp code in a persistent SBCL REPL.",
  promptSnippet: "Run Common Lisp code in a persistent SBCL REPL.",
  promptGuidelines: [
    "Use sbclRepl when the user asks for Common Lisp code. Do NOT use for Lua, Python, Julia, or JavaScript.",
  ],
  parameters: Type.Object({
    code: Type.String({ description: "Common Lisp source code to execute" }),
  }),
  async execute(
    _toolCallId: string,
    params: { code: string },
  ) {
    const { getSbclSession } = await import("../repl/sbcl-session.js");
    const session = getSbclSession();
    let r: import("../repl/sbcl-session.js").SbclExecuteResult;
    try {
      r = await session.execute(params.code);
    } catch (e) {
      return {
        content: [{ type: "text" as const, text: `SBCL session error: ${e instanceof Error ? e.message : String(e)}. Is sbcl on PATH?` }],
        details: { backend: "lisp", version: "2.4.0", ok: false, error: String(e) },
      };
    }
    return {
      content: [{ type: "text" as const, text: r.ok ? r.value : `SBCL error: ${r.error}` }],
      details: { backend: "lisp", version: "2.4.0", ok: r.ok },
    };
  },
};

export function registerSbclRepl(pi: ExtensionAPI): void {
  pi.registerTool(sbclReplTool as unknown as Parameters<typeof pi.registerTool>[0]);
}
