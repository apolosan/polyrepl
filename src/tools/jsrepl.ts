// RF-99: jsreplTool — third per-language delegate behind polyreplTool.
// Mirrors luareplTool/pyreplTool structure; uses JsBackend (node subprocess + bridge.mjs).
// Render helpers are minimal stubs (no renderCall/renderResult customization) to
// keep parity with the canonical polyrepl rendering pipeline.
import { Type } from "typebox";
import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { JsBackend } from "../repl/backend-js.js";
import { LuaReplSession } from "../repl/session.js";
import { setHelpersSectionVisible } from "./polyrepl.js";

/** Per-project session pool (one LuaReplSession per projectRoot, JS backend). */
const sessionByRoot = new Map<string, LuaReplSession>();

/** RF-784: test isolation — kill all sessions. */
export function killAllJsReplForTests(): void {
  for (const sess of sessionByRoot.values()) {
    try { sess.kill?.(); } catch { /* ignore */ }
  }
  sessionByRoot.clear();
}

function getSession(projectRoot: string): LuaReplSession {
  let s = sessionByRoot.get(projectRoot);
  if (!s) {
    s = new LuaReplSession(projectRoot, new JsBackend());
    sessionByRoot.set(projectRoot, s);
  }
  return s;
}

const JSREPL_DESCRIPTION =
  "Execute plain JavaScript via Node.js >= 18 (third language backend). " +
  "Persists AGENT_STATE across turns. Supports top-level await (TLA). " +
  "No new runtime dependencies. Use the `/polyrepl js on` slash command to switch.";

const params = Type.Object({
  code: Type.String({
    description: "JavaScript source to execute. Last expression value is rendered; console.log output is captured.",
  }),
  signal: Type.Optional(Type.String()),
});

export const jsreplTool = {
  name: "jsrepl",
  label: "JavaScript REPL",
  description: JSREPL_DESCRIPTION,
  parameters: params,

  async execute(
    _toolCallId: string,
    paramsObj: { code: string; signal?: string },
    signal: AbortSignal | undefined,
    _onUpdate: unknown,
    ctx: { cwd: string; ui?: unknown },
  ): Promise<AgentToolResult<unknown>> {
    const projectRoot = ctx.cwd;
    const session = getSession(projectRoot);
    setHelpersSectionVisible(true);
    try {
      const result = await (session as any).runTurn(paramsObj.code, { signal });
      return {
        content: [{ type: "text" as const, text: result.text ?? "" }],
        details: {
          polyreplLanguage: "js" as const,
          captured: result.captured,
          ok: result.ok,
        },
      };
    } catch (e) {
      return {
        content: [{ type: "text" as const, text: `JSREPL: turn failed: ${(e as Error).message}` }],
        details: { polyreplLanguage: "js" as const, error: true },
      };
    }
  },
};

export default jsreplTool;
