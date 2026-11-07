// RF-1113: the TOOL mode reaches the MODEL through the tool definition.
//
// RED-first (AGENTS.md Restriction 2).
//
// The unit tests prove the flag, the grammar and the turn; this e2e proves the last
// mile — the tool DEFINITION the model reads carries the grammar when the mode is ON
// and does NOT when the mode is OFF — and that the extension loads in a real pi
// session with the tool registered and active.
//
// The session root is bound by the extension's own `session_start` handler (the
// description getter has no `ctx`), so the test drives that handler explicitly.
import { join } from "node:path";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import polyreplExtension from "../../src/index.js";

function writeMode(root: string, on: boolean): void {
  mkdirSync(join(root, ".agent"), { recursive: true });
  writeFileSync(
    join(root, ".agent", "polyrepl-state.json"),
    JSON.stringify({ __polyrepl_only_tool__: on }),
  );
}

/** Load the extension and return the registered tool + the event handlers it declared. */
function loadExtension(): {
  tool: { name: string; readonly description: string } | undefined;
  handlers: Map<string, Array<(event: unknown, ctx: unknown) => Promise<void> | void>>;
} {
  // The extension (and the CLM wiring) may register SEVERAL handlers for the same
  // event — keep them all, so the test drives the polyrepl one.
  const handlers = new Map<string, Array<(event: unknown, ctx: unknown) => Promise<void> | void>>();
  let tool: { name: string; readonly description: string } | undefined;
  const api = {
    on: (event: string, handler: (event: unknown, ctx: unknown) => Promise<void> | void) => {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
    },
    registerTool: (definition: { name: string; readonly description: string }) => {
      // the extension also registers the CLM tools — keep only polyrepl.
      // The DEFINITION is kept (not the description string): the description is a
      // getter re-read by pi on every prompt build (RF-325), so it must be read
      // AFTER the session_start handler bound the session root.
      if (definition.name === "polyrepl") tool = definition;
    },
    registerCommand: () => {},
    getActiveTools: () => ["polyrepl"],
    getAllTools: () => [{ name: "polyrepl", sourceInfo: { source: "extension" } }],
    setActiveTools: () => {},
    appendEntry: () => {},
    sendMessage: () => {},
  };
  polyreplExtension(api as never);
  return { tool, handlers };
}

describe("RF-1113: the TOOL mode is visible in the tool definition the model reads", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "pi-e2e-onlytool-"));
  });
  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  it("RF-1113a: with the mode ON, the registered description states the call grammar", async () => {
    writeMode(cwd, true);
    const { tool, handlers } = loadExtension();
    for (const handler of handlers.get("session_start") ?? []) await handler({}, { cwd });
    expect(tool?.name).toBe("polyrepl");
    expect(tool?.description).toContain("@tool");
  });

  it("RF-1113b: with the mode OFF, the description is the plain REPL contract", async () => {
    writeMode(cwd, false);
    const { tool, handlers } = loadExtension();
    for (const handler of handlers.get("session_start") ?? []) await handler({}, { cwd });
    expect(tool?.name).toBe("polyrepl");
    expect(tool?.description).not.toContain("@tool");
  });

  it("RF-1113d: with NO preference file the description states the DEFAULT grammar (SCRIPT is the default)", async () => {
    // RF-NARR-REG (§5.5): the shipped default is SCRIPT mode; the TOOL-CALL
    // grammar is the explicit opt-in (RF-1113a).
    const { tool, handlers } = loadExtension();
    for (const handler of handlers.get("session_start") ?? []) await handler({}, { cwd });
    expect(tool?.name).toBe("polyrepl");
    expect(tool?.description).not.toContain("@tool");
  });

  // @slow: loads the real pi resource loader (~hundreds of ms)
  it("RF-1113c: the real pi session registers the polyrepl tool as active", async () => {
    writeMode(cwd, true);
    const agentDir = join(cwd, "agent");
    const settingsManager = SettingsManager.inMemory();
    const loader = new DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager,
      extensionFactories: [polyreplExtension],
    });
    await loader.reload();
    const { session } = await createAgentSession({
      cwd,
      agentDir,
      settingsManager,
      sessionManager: SessionManager.inMemory(),
      resourceLoader: loader,
      sessionStartEvent: { type: "session_start", reason: "new" } as never,
    });
    try {
      expect(session.getAllTools().map((t) => t.name)).toContain("polyrepl");
      expect(session.getActiveToolNames()).toContain("polyrepl");
    } finally {
      session.dispose?.();
    }
  }, 15_000);
});
