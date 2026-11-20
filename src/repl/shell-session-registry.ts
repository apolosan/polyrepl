// src/repl/shell-session-registry.ts
//
// RF-SEAM-06 (PLAN_ASYNC_MODE §3.3): shell session OWNERSHIP moved into the repl
// layer.
//
// The shell language has no `ReplSession`: `ShellSession` (`src/shell/bridge.mjs`)
// keeps its own bash subprocess, its own snapshot file (`agent_state.sh`) and its
// own helper directory. The singleton used to live inside `src/tools/shellrepl.ts`,
// which made it unreachable for the job lane — the lane may only talk to the repl
// layer, or every language would need a branch into the tool tree.
//
// Moving the map here keeps exactly ONE live shell session per project root, so a
// promoted job and the main turn can never fight over the same snapshot file.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { currentMcpTurn } from "../mcp/turn-budget.js";
import { ShellBackend } from "./backend-shell.js";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
import { ShellSession } from "../shell/bridge.mjs";

/** Directory holding the bundled shell helpers (`*.sh`). */
export function shellHelpersDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // dist/repl/shell-session-registry.js -> dist/shell/helpers
  // src/repl/shell-session-registry.ts -> src/shell/helpers
  return path.resolve(here, "..", "shell", "helpers");
}

/** RF-SH-010: per-project AGENT_STATE snapshot path (session convention). */
export function shellStatePath(projectRoot: string): string {
  return path.join(projectRoot, ".agent", "snapshots", "agent_state.sh");
}

/** Per-projectRoot live session (state persists across turns within a session). */
const sessions = new Map<string, ShellSession>();

/** The one live shell session for `projectRoot`, created on first use. */
export async function getShellSession(projectRoot: string): Promise<ShellSession> {
  const existing = sessions.get(projectRoot);
  if (existing) return existing;
  const backend = new ShellBackend();
  const discovery = await backend.discover({ projectRoot }).catch(() => ({
    bin: "bash",
    version: "0",
    args: ["-i"] as string[],
  }));
  const statePath = shellStatePath(projectRoot);
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const session = new ShellSession({
    bin: discovery.bin,
    cwd: projectRoot,
    statePath,
    helpersDirs: [shellHelpersDir()],
    defaultTimeoutMs: 10_000,
    // RF-NMCP-020: the shell runs `mcp_call` in a separate process, so the
    // single-call budget is carried by env vars injected per turn.
    mcpTurnProvider: () => currentMcpTurn(),
  });
  sessions.set(projectRoot, session);
  return session;
}

/** Kill every tracked shell subprocess and drop the singletons (test teardown). */
export function resetShellSessionRegistry(): void {
  for (const session of sessions.values()) session.kill("SIGKILL");
  sessions.clear();
}
