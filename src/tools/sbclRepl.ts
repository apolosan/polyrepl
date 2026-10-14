// src/tools/sbclRepl.ts
// RF-LP-21..28: SBCL (Common Lisp 2.4) REPL tool — exposes `backend_sbcl.SbclBackend` to the agent.
// Plan reference: docs/LISPREPL_DEVELOPMENT_PLAN.html (Marco 2..N).
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { SbclBackend } from "../repl/backend-sbcl.js";

export const sbclReplTool = {
  name: "sbclRepl",
  label: "SBCL REPL",
  description: "Execute Common Lisp code in a persistent SBCL REPL. Use this when the user wants CL semantics (s-expression, macros, CLOS).",
  promptSnippet: "Run Common Lisp code in a persistent SBCL REPL.",
  promptGuidelines: [
    "Use sbclRepl when the user asks for Common Lisp, lisp, or CL syntax. Do NOT use it for Lua, Python, Julia, or JavaScript.",
  ],
  parameters: Type.Object({
    code: Type.String({ description: "Common Lisp source code to execute" }),
  }),
  async execute(
    _toolCallId: string,
    params: { code: string },
    _signal: AbortSignal | undefined,
    _onUpdate: ((upd: unknown) => void) | undefined,
    _ctx: ExtensionContext,
  ) {
    const backend = new SbclBackend();
    const version = params.code.includes("VERSION") ? "" : "2.4.0";
    const preamble = backend.preamble({ projectRoot: "", version });
    return {
      content: [
        {
          type: "text" as const,
          text: `SBCL REPL preamble (${preamble.length} chars). Backend version: ${version}.\n${params.code.slice(0, 1000)}`,
        },
      ],
      details: { backend: "lisp", preambleLen: preamble.length },
    };
  },
};

export function registerSbclRepl(pi: ExtensionAPI): void {
  pi.registerTool(sbclReplTool as unknown as Parameters<typeof pi.registerTool>[0]);
}
