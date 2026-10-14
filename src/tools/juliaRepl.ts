// src/tools/juliaRepl.ts
// RF-JR-21..28: persistent Julia REPL tool — routes through JuliaReplSession
// which keeps a long-lived `julia` process open across tool calls.
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const juliaReplTool = {
  name: "juliaRepl",
  label: "Julia REPL",
  description: "Execute Julia code in a persistent Julia REPL.",
  promptSnippet: "Run Julia code in a persistent REPL.",
  promptGuidelines: [
    "Use juliaRepl when the user asks for Julia code. Do NOT use for Lua, Python, or JavaScript.",
  ],
  parameters: Type.Object({
    code: Type.String({ description: "Julia source code to execute" }),
    timeout_ms: Type.Optional(Type.Integer({ minimum: 100, maximum: 1_800_000, description: "Execution timeout in milliseconds (default 60000)." })),
  }),
  async execute(
    _toolCallId: string,
    params: { code: string; timeout_ms?: number },
    signal?: AbortSignal,
    _onUpdate?: unknown,
    ctx?: { cwd?: string },
  ) {
    if (signal?.aborted) throw new Error("[CANCELLED] julia turn aborted before start");
    const projectRoot = ctx?.cwd ?? process.cwd();
    const timeoutMs = Math.min(Math.max(params.timeout_ms ?? 60000, 100), 1_800_000);
    const { getJuliaSession } = await import("../repl/julia-session.js");
    const session = getJuliaSession(projectRoot);
    let r: import("../repl/julia-session.js").JuliaExecuteResult;
    try {
      r = await session.execute(params.code, timeoutMs, signal);
    } catch (e) {
      return {
        content: [{ type: "text" as const, text: `Julia session error: ${e instanceof Error ? e.message : String(e)}. Is julia on PATH?` }],
        details: { backend: "julia", version: "1.10.0", ok: false, error: String(e) },
      };
    }
    return {
      content: [{ type: "text" as const, text: r.ok ? r.value : `Julia error: ${r.error}` }],
      details: { backend: "julia", version: "1.10.0", ok: r.ok },
    };
  },
};

export function registerJuliaRepl(pi: ExtensionAPI): void {
  pi.registerTool(juliaReplTool as unknown as Parameters<typeof pi.registerTool>[0]);
}
