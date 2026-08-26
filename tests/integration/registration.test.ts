import { describe, expect, it, vi } from "vitest";
import luareplExtension from "../../src/index.js";

// RF-01 (registro) + RF-12 (deactivate padrão no session_start):
// factory registra tool `luarepl` + comando `/luarepl` (distinto da tool).
describe("luareplExtension — registro e RF-12", () => {
  it("registra tool+comando e desativa builtins no session_start", async () => {
    const registerTool = vi.fn();
    const on = vi.fn();
    let startHandler: ((evt: unknown, ctx: unknown) => Promise<void>) | null = null;
    on.mockImplementation(((evt: string, cb: never) => {
      if (evt === "session_start") startHandler = cb as typeof startHandler;
    }) as never);

    const active = ["read", "bash", "luarepl"];
    const fakePi = {
      registerTool,
      on,
      registerCommand: vi.fn(),
      getActiveTools: () => [...active],
      getAllTools: () =>
        active.map((name) => ({
          name,
          sourceInfo: { source: name === "luarepl" ? "extension" : "builtin" },
        })),
      setActiveTools: (names: string[]) => {
        active.splice(0, active.length, ...names);
      },
    };
    luareplExtension(fakePi as never);

    // TOOL registrada
    expect(registerTool).toHaveBeenCalledTimes(1);
    expect(active).toEqual(["read", "bash", "luarepl"]); // nada muda no load

    // listener session_start registrado
    expect(on).toHaveBeenCalledWith("session_start", expect.any(Function));
    await startHandler!({}, {});

    // RF-12: após session_start, somente luarepl permanece
    expect(active).toEqual(["luarepl"]);

    // contrato da tool
    const def = registerTool.mock.calls[0]![0] as Record<string, unknown>;
    expect(def.name).toBe("luarepl");
    expect(String(def.description)).toMatch(/REPL Lua persistente/i);

    // COMANDO /luarepl registrado (distinto da tool)
    expect(fakePi.registerCommand).toHaveBeenCalledWith(
      "luarepl",
      expect.objectContaining({ handler: expect.any(Function) }),
    );

    const params = def.parameters as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    expect(params.properties?.code).toBeDefined();
    expect(params.properties?.timeout_ms).toBeDefined();
    expect(params.required).toContain("code");

    const guidelines = def.promptGuidelines as string[];
    for (const g of guidelines) {
      // contrato da doc pi: cada guideline cita o nome da tool
      expect(g).toMatch(/\bluarepl\b/);
    }
    expect(typeof def.execute).toBe("function");
  });
});
