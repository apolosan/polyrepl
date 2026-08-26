import { describe, expect, it, vi } from "vitest";
import { registerBuiltinToggleCommand } from "../../src/tools/builtin-toggle.js";

// RF-10/RF-11/RNF-07: comando /luarepl builtin activate|deactivate.
// Handler testado contra API real do pi (getActiveTools/getAllTools/setActiveTools
// simuladas por captura — o contrato sob teste é a LÓGICA de toggle, não os stubs).
function makeFakePi(opts?: { builtinExtra?: string[] }) {
  const active = ["read", "bash", "edit", "write", "grep", "luarepl", "mcp_outro"];
  const all = [...active.map((name) => ({ name, sourceInfo: { source: name === "luarepl" ? "extension" : name === "mcp_outro" ? "mcp" : "builtin" } }))];
  return {
    active,
    all,
    getActiveTools: vi.fn(() => [...active]),
    getAllTools: vi.fn(() => all),
    setActiveTools: vi.fn((names: string[]) => {
      active.splice(0, active.length, ...names);
    }),
    notify: vi.fn(),
  };
}

function run(pi: ReturnType<typeof makeFakePi>, args?: string) {
  let handler: (args: string | undefined, ctx: unknown) => Promise<void> = async () => {};
  const api = {
    registerCommand: (_name: string, def: { handler: typeof handler }) => {
      handler = def.handler;
    },
    getActiveTools: pi.getActiveTools,
    getAllTools: pi.getAllTools,
    setActiveTools: pi.setActiveTools,
  };
  registerBuiltinToggleCommand(api as never);
  return handler(args, { ui: { notify: pi.notify } });
}

describe("/luarepl builtin toggle (RF-10, RF-11, RNF-07)", () => {
  it("RF-10: deactivate desativa SOMENTE builtins; extension e MCP permanecem", async () => {
    const pi = makeFakePi();
    await run(pi, "builtin deactivate");
    expect(pi.setActiveTools).toHaveBeenCalledTimes(1);
    const next = pi.setActiveTools.mock.calls[0]![0] as string[];
    expect(next.sort()).toEqual(["luarepl", "mcp_outro"]);
    expect(pi.notify.mock.calls[0]![0]).toMatch(/desativada/i);
  });

  it("RF-11: activate restaura builtins preservando o que já estava ativo", async () => {
    const pi = makeFakePi();
    await run(pi, "builtin deactivate");
    // usuário habilita algo próprio entre deactivate/activate
    pi.setActiveTools(["luarepl", "mcp_outro", "mcp_extra"]);
    await run(pi, "builtin activate");
    const next = pi.setActiveTools.mock.calls.at(-1)![0] as string[];
    for (const b of ["read", "bash", "edit", "write", "grep"]) expect(next).toContain(b);
    for (const keep of ["luarepl", "mcp_outro", "mcp_extra"]) expect(next).toContain(keep);
  });

  it("RNF-07: deactivate é idempotente (2x == 1x)", async () => {
    const pi = makeFakePi();
    await run(pi, "builtin deactivate");
    await run(pi, "builtin deactivate");
    const last = pi.setActiveTools.mock.calls.at(-1)![0] as string[];
    expect(last.sort()).toEqual(["luarepl", "mcp_outro"]);
  });

  it("RNF-07: activate sem deactivate prévio é no-op seguro (notifica)", async () => {
    const pi = makeFakePi();
    await run(pi, "builtin activate");
    expect(pi.setActiveTools).not.toHaveBeenCalled();
    expect(pi.notify.mock.calls[0]![0]).toMatch(/nada a restaurar|já ativas/i);
  });
  it("args inválidos não tocam setActiveTools e informam uso", async () => {
    const pi = makeFakePi();
    // NOTA: args undefined/vazio NAO e invalido — dispara o default (help + deactivate-all).
    await run(pi, "builtin explodir");
    await run(pi, "activate"); // falta subcomando builtin
    expect(pi.setActiveTools).not.toHaveBeenCalled();
    expect(pi.notify.mock.calls[0]![0]).toMatch(/uso/i);
  });
});
