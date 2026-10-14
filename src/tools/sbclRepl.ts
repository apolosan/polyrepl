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
    timeout_ms: Type.Optional(Type.Integer({ minimum: 100, maximum: 1_800_000, description: "Execution timeout in milliseconds (default 30000)." })),
  }),
  async execute(
    _toolCallId: string,
    params: { code: string; timeout_ms?: number },
    signal?: AbortSignal,
    _onUpdate?: unknown,
    ctx?: { cwd?: string },
  ) {
    if (signal?.aborted) throw new Error("[CANCELLED] sbcl turn aborted before start");
    const projectRoot = ctx?.cwd ?? process.cwd();
    const timeoutMs = Math.min(Math.max(params.timeout_ms ?? 30000, 100), 1_800_000);
    const { getSbclSession } = await import("../repl/sbcl-session.js");
    const session = getSbclSession(projectRoot);
    let r: import("../repl/sbcl-session.js").SbclExecuteResult;
    try {
      r = await session.execute(params.code, timeoutMs, signal);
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
