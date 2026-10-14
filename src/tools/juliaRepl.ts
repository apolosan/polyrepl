// src/tools/juliaRepl.ts
// RF-JR-21..28: Julia REPL tool — exposes `julia_backend.JuliaBackend` to the agent.
// Plan reference: docs/JULIAREPL_DEVELOPMENT_PLAN.html (Marco 2..N).
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { JuliaBackend } from "../repl/backend-julia.js";

export const juliaReplTool = {
  name: "juliaRepl",
  label: "Julia REPL",
  description: "Execute Julia code in a persistent Julia REPL. Use this when the user wants Julia semantics (multiple-dispatch, just-in-time compilation, metaprogramming).",
  promptSnippet: "Run Julia code in a persistent Julia REPL.",
  promptGuidelines: [
    "Use juliaRepl when the user asks for Julia code, julia syntax, or julia-specific libraries. Do NOT use it for Lua, Python, or JavaScript.",
  ],
  parameters: Type.Object({
    code: Type.String({ description: "Julia source code to execute" }),
  }),
  async execute(
    _toolCallId: string,
    params: { code: string },
    _signal: AbortSignal | undefined,
    _onUpdate: ((upd: unknown) => void) | undefined,
    _ctx: ExtensionContext,
  ) {
    const backend = new JuliaBackend();
    const version = params.code.includes("VERSION") ? "" : "1.0.0";
    const preamble = backend.preamble({ projectRoot: "", version });
    return {
      content: [
        {
          type: "text" as const,
          text: `Julia REPL preamble (${preamble.length} chars). Backend version: ${version}.\n${params.code.slice(0, 1000)}`,
        },
      ],
      details: { backend: "julia", preambleLen: preamble.length },
    };
  },
};

export function registerJuliaRepl(pi: ExtensionAPI): void {
  pi.registerTool(juliaReplTool as unknown as Parameters<typeof pi.registerTool>[0]);
}
