import { describe, expect, it, vi } from "vitest";
import {
  activateExtensions,
  deactivateExtensions,
} from "../../src/tools/extension-toggle.js";
import { registerBuiltinToggleCommand } from "../../src/tools/builtin-toggle.js";

// RF-28/RF-29/RF-30/RNF-07: comando /luarepl extensions activate|deactivate.
// Contrato sob teste = LOGICA de toggle sobre a API real do pi
// (getActiveTools/getAllTools/setActiveTools simuladas por captura).
// Cenario real motivador: desativar ctx_batch_execute (MCP context-mode)
// para o agente preferir a tool luarepl - sem tocar builtins nem a propria luarepl.
function makeFakePi(opts?: { extraExtensionTools?: string[] }) {
  const extensionTools = ["ctx_batch_execute", "ctx_search", ...(opts?.extraExtensionTools ?? [])];
  const allTools = [
    ...["read", "bash", "edit"].map((name) => ({ name, sourceInfo: { source: "builtin" } })),
    { name: "luarepl", sourceInfo: { source: "local" } },
    ...extensionTools.map((name) => ({ name, sourceInfo: { source: "local" } })),
  ];
  let active = [...allTools.map((t) => t.name)];
  const pi = {
    notify: vi.fn(),
    setActiveToolsCalls: [] as string[][],
    getActiveTools: () => [...active],
    getAllTools: () => allTools.map((t) => ({ ...t })),
    setActiveTools: (names: string[]) => {
      pi.setActiveToolsCalls.push(names);
      active = [...names];
    },
  };
  return pi;
}

async function run(pi: ReturnType<typeof makeFakePi>, args: string): Promise<void> {
  const api = {
    getActiveTools: pi.getActiveTools,
    getAllTools: pi.getAllTools,
    setActiveTools: pi.setActiveTools,
    registerCommand: (
      _name: string,
      o: { handler: (a: string, c: unknown) => Promise<void> },
    ) => o.handler(args, { ui: { notify: pi.notify } }),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await registerBuiltinToggleCommand(api as any);
}

describe("/luarepl extensions toggle (RF-28, RF-29, RF-30)", () => {
  it("RF-28: deactivate only toggles tools from OTHER extensions/MCP; luarepl and built-ins remain", async () => {
    const pi = makeFakePi();
    await run(pi, "extensions deactivate");
    expect(pi.setActiveToolsCalls.length).toBe(1);
    expect([...pi.setActiveToolsCalls[0]!].sort()).toEqual(["bash", "edit", "luarepl", "read"]);
    expect(pi.notify.mock.calls[0]![0]).toMatch(/deactivated/i);
  });

  it("RF-29: activate restores extension tools preserving the current selection", async () => {
    const pi = makeFakePi();
    await run(pi, "extensions deactivate");
    pi.setActiveTools(["luarepl", "read"]);
    await run(pi, "extensions activate");
    const next = pi.setActiveToolsCalls.at(-1)!;
    for (const t of ["ctx_batch_execute", "ctx_search"]) expect(next).toContain(t);
    for (const keep of ["luarepl", "read"]) expect(next).toContain(keep);
  });

  it("RF-30: luarepl is never a target — repeated deactivate keeps luarepl always active", async () => {
    const pi = makeFakePi();
    await run(pi, "extensions deactivate");
    await run(pi, "extensions deactivate");
    for (const call of pi.setActiveToolsCalls) {
      expect(call).toContain("luarepl");
      expect(call).not.toContain("ctx_batch_execute");
    }
  });

  it("RNF-07: activate without a prior deactivate is a safe no-op (notifies, does not call setActiveTools)", async () => {
    const pi = makeFakePi();
    await run(pi, "extensions activate");
    expect(pi.setActiveToolsCalls.length).toBe(0);
    expect(pi.notify.mock.calls[0]![0]).toMatch(/nada a restaurar|already active/i);
  });

  it("RF-28: extra extensions are reachable (derived from getAllTools, no cache)", async () => {
    const pi = makeFakePi({ extraExtensionTools: ["nova_tool"] });
    await run(pi, "extensions deactivate");
    expect(pi.setActiveToolsCalls.at(-1)).not.toContain("nova_tool");
  });

  it("pure functions: deactivateExtensions/activateExtensions expose a coherent ToggleResult", () => {
    const pi = makeFakePi();
    const api = {
      getActiveTools: pi.getActiveTools,
      getAllTools: pi.getAllTools,
      setActiveTools: pi.setActiveTools,
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const a = api as any;
    const off = deactivateExtensions(a);
    expect(off.changed).toBe(true);
    expect(off.message).toMatch(/deactivated/i);
    const offAgain = deactivateExtensions(a);
    expect(offAgain.changed).toBe(false);
    const on = activateExtensions(a);
    expect(on.changed).toBe(true);
    expect(on.message).toMatch(/restored/i);
  });

  it("invalid args for the extensions subcommand do not touch setActiveTools and report usage", async () => {
    const pi = makeFakePi();
    await run(pi, "extensions explodir");
    await run(pi, "extensios deactivate");
    expect(pi.setActiveToolsCalls.length).toBe(0);
    expect(pi.notify.mock.calls[0]![0]).toMatch(/usage/i);
  });
});
