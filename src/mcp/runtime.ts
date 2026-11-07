// src/mcp/runtime.ts
//
// RF-NMCP-013 (kill switch) + wiring helpers: one McpManager per project root,
// the sub-LLM tool hooks built on top of it, and the one-shot [MCP] section
// helper consumed by every tool surface.

import type { ToolLoopHooks, SubLlmToolSpec } from "../rlm/backend.js";
import { McpManager } from "./manager.js";
import { consumeMcpSection, renderMcpSection, setMcpSectionVisible } from "./catalog.js";
import { DEFAULT_MAX_DECLARED_TOOLS } from "./registry.js";

const managers = new Map<string, McpManager>();

/** RF-NMCP-013: `POLYREPL_MCP=0` disables the whole native layer. */
export function isMcpEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.POLYREPL_MCP !== "0";
}

export function getMcpManager(projectRoot: string): McpManager {
  let manager = managers.get(projectRoot);
  if (!manager) {
    manager = new McpManager({
      projectRoot,
      maxDeclaredTools: readMaxDeclaredTools(),
    });
    managers.set(projectRoot, manager);
  }
  return manager;
}

function readMaxDeclaredTools(): number {
  const raw = process.env.POLYREPL_MCP_MAX_DECLARED;
  const parsed = raw === undefined ? Number.NaN : Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_DECLARED_TOOLS;
}

/**
 * Test isolation: shut every manager down before dropping it. A live manager
 * keeps its idle sweep timer and may journal into the project root, racing the
 * tmpdir teardown (ENOTEMPTY). `shutdown()` clears the timer synchronously.
 */
export function resetMcpManagersForTests(): void {
  for (const manager of [...managers.values()]) {
    void manager.shutdown().catch(() => {});
  }
  managers.clear();
}

export async function shutdownMcpManagers(): Promise<void> {
  for (const manager of [...managers.values()]) {
    await manager.shutdown().catch(() => {});
  }
  managers.clear();
}

/** Default per-turn cap of native MCP calls issued by sub-LLMs. */
export const DEFAULT_MAX_MCP_CALLS_PER_TURN = 1;

/**
 * RF-NMCP-008/009 + RNF-NMCP-006: tool hooks for the sub-LLM backend.
 * Returns undefined when the layer is disabled so `createHostRegistryBackend`
 * keeps its legacy shape (no tools declared, no extra round trips).
 */
export function buildSubLlmToolHooks(
  projectRoot: string,
  opts?: { manager?: McpManager },
): ToolLoopHooks | undefined {
  if (!isMcpEnabled()) return undefined;
  const manager = opts?.manager ?? getMcpManager(projectRoot);
  let callsThisTurn = 0;

  return {
    async tools(): Promise<SubLlmToolSpec[]> {
      const declared = await manager.declaredTools();
      const specs: SubLlmToolSpec[] = declared.map((tool) => ({
        name: tool.name,
        description: `${tool.description} (MCP server: ${tool.server})`,
        parameters: tool.parameters,
      }));
      // Meta-tool: reaches servers whose tools are not declared directly
      // (directTools:false / exposure codemode) without inflating the prompt.
      const statuses = manager.listServers().filter((s) => s.enabled && !s.hidden && !s.needsAuth);
      if (statuses.length > 0) {
        // RF-NMCP-019: name the known tools so the model picks the right one.
        const parts: string[] = [];
        let budget = 320;
        for (const status of statuses) {
          const names = manager.toolNames(status.name);
          if (names.length === 0) continue;
          const piece = `${status.name}: ${names.slice(0, 8).join(", ")}${names.length > 8 ? ", …" : ""}`;
          if (piece.length > budget) break;
          parts.push(piece);
          budget -= piece.length;
        }
        specs.push({
          name: "mcp_call",
          description:
            "Call any tool on a configured MCP server by name (use for servers not listed directly). " +
            "RF-NMCP-020: at most ONE MCP tool execution per polyrepl invocation — a second call is refused with turn_budget_exhausted." +
            (parts.length > 0 ? ` Known tools — ${parts.join("; ")}` : ""),
          parameters: {
            type: "object",
            properties: {
              server: { type: "string", description: "MCP server name" },
              tool: { type: "string", description: "tool name on that server" },
              args: { type: "object", description: "tool arguments (JSON object)" },
            },
            required: ["server", "tool"],
          },
        });
      }
      return specs;
    },

    async execute(name: string, args: Record<string, unknown>): Promise<string> {
      if (callsThisTurn >= DEFAULT_MAX_MCP_CALLS_PER_TURN) {
        return "MCP call budget for this turn is exhausted; answer with what you have.";
      }
      callsThisTurn += 1;
      if (name === "mcp_call") {
        const server = typeof args.server === "string" ? args.server : "";
        const tool = typeof args.tool === "string" ? args.tool : "";
        const callArgs = args.args && typeof args.args === "object" && !Array.isArray(args.args) ? (args.args as Record<string, unknown>) : {};
        if (server === "" || tool === "") return "ERROR: mcp_call requires 'server' and 'tool'";
        const result = await manager.call(server, tool, callArgs);
        return result.ok ? result.text : `ERROR[${result.error_class ?? "rpc"}]: ${result.text}`;
      }
      const result = await manager.callNormalized(name, args);
      return result.ok ? result.text : `ERROR[${result.error_class ?? "rpc"}]: ${result.text}`;
    },

    maxRounds: 3,
  };
}

/**
 * RF-NMCP-010: render the one-shot [MCP] section for a turn, or undefined when
 * the gate is closed / the layer is disabled. Hidden servers never leak.
 */
export function mcpSectionForTurn(projectRoot: string): string | undefined {
  if (!isMcpEnabled()) return undefined;
  if (!consumeMcpSection()) return undefined;
  try {
    const manager = getMcpManager(projectRoot);
    const statuses = manager.listServers();
    const toolsByServer = new Map<string, string[]>();
    for (const status of statuses) {
      const names = manager.toolNames(status.name);
      if (names.length > 0) toolsByServer.set(status.name, names);
    }
    return renderMcpSection(statuses, undefined, toolsByServer);
  } catch {
    return undefined;
  }
}

/** Re-arm the [MCP] gate on session boundaries (mirrors the [HELPERS] gate). */
export function rearmMcpSection(): void {
  setMcpSectionVisible(true);
}
