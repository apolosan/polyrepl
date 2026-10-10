import { describe, expect, it, vi } from "vitest";
import polyreplExtension from "../../src/index.js";

// RF-01 (registro) + RF-12 (deactivate padrão no session_start):
// factory registra tool `polyrepl` + comando `/polyrepl` (distinto da tool).
describe("polyreplExtension — registro e RF-12", () => {
  it("registra tool+comando e desativa builtins no session_start", async () => {
    const registerTool = vi.fn();
    const on = vi.fn();
    const startHandlers: Array<(evt: unknown, ctx: unknown) => Promise<void>> = [];
    on.mockImplementation(((evt: string, cb: never) => {
      if (evt === "session_start") startHandlers.push(cb as (evt: unknown, ctx: unknown) => Promise<void>);
    }) as never);

    const active = ["read", "bash", "polyrepl"];
    const fakePi = {
      registerTool,
      on,
      registerCommand: vi.fn(),
      getActiveTools: () => [...active],
      getAllTools: () =>
        active.map((name) => ({
          name,
          sourceInfo: { source: name === "polyrepl" ? "extension" : "builtin" },
        })),
      setActiveTools: (names: string[]) => {
        active.splice(0, active.length, ...names);
      },
    };
    polyreplExtension(fakePi as never);

    // TOOLs registradas (RF-01 + RF-W-CLM-1): polyrepl + 3 CLM tools (live_context,
    // live_context_annotate, live_context_recall) via installClmExtension. The wiring
    // is a layered extension; pi supports multiple tools per extension. RF-01 still holds
    // for the FIRST registration (the polyrepl tool itself). RF-W-CLM-1 is the new contract
    // (wired by this same turn — see tests/integration/clm/extension-wiring.test.ts).
    const registeredToolNames = (registerTool.mock.calls as Array<[{ name: string }]>).map((c) => c[0].name);
    expect(registeredToolNames).toContain("polyrepl");
    expect(registeredToolNames).toContain("live_context");
    expect(registeredToolNames).toContain("live_context_annotate");
    expect(registeredToolNames).toContain("live_context_recall");
    expect(active).toEqual(["read", "bash", "polyrepl"]); // nada muda no load

    // listener session_start registrado
    expect(on).toHaveBeenCalledWith("session_start", expect.any(Function));
    expect(startHandlers.length).toBeGreaterThanOrEqual(2); for (const h of startHandlers) await h({}, {});

    // RF-12: após session_start, somente polyrepl permanece
    expect(active).toEqual(["polyrepl"]);

    // contrato da tool
    const def = registerTool.mock.calls[0]![0] as Record<string, unknown>;
    expect(def.name).toBe("polyrepl");
    expect(String(def.description)).toMatch(/polyglot REPL/i);

    // COMANDO /polyrepl registrado (distinto da tool)
    expect(fakePi.registerCommand).toHaveBeenCalledWith(
      "polyrepl",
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
      expect(g).toMatch(/\bpolyrepl\b/);
    }
    expect(typeof def.execute).toBe("function");
  });
});
