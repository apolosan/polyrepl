import { describe, expect, it, vi, type Mock } from "vitest";
import type { BuiltinToggleApi } from "../../src/tools/builtin-toggle.js";
import { ensureDefaultRepl, DEFAULT_REPL } from "../../src/tools/repl-toggle.js";

// RF-140: session_start boot helper. Idempotent. Python is the default REPL.
// RF-99 consolidation: there is only ONE tool (`polyrepl`), so the boot helper
// just ensures `polyrepl` is in the active set when nothing is active.
function makePi(active: string[]) {
  return {
    getActiveTools: vi.fn(() => [...active]),
    getAllTools: vi.fn(() =>
      active.map((name) => ({
        name,
        sourceInfo: {
          source:
            name === "polyrepl"
              ? "extension"
              : name === "mcp_outro"
                ? "mcp"
                : "builtin",
        },
      })),
    ),
    setActiveTools: vi.fn((names: string[]) => {
      active.splice(0, active.length, ...names);
    }) as unknown as BuiltinToggleApi["setActiveTools"],
  };
}

function setCalls(pi: ReturnType<typeof makePi>): string[][] {
  return (pi.setActiveTools as unknown as Mock).mock.calls.map((c: unknown[]) => c[0] as string[]);
}

describe("ensureDefaultRepl (RF-140 + RF-99)", () => {
  it("RF-140: DEFAULT_REPL constant is 'python'", () => {
    expect(DEFAULT_REPL).toBe("python");
  });

  it("RF-140 (RF-99): neither polyrepl active -> activates polyrepl (the default)", () => {
    const pi = makePi(["read", "bash"]);
    const r = ensureDefaultRepl(pi);
    expect(r.changed).toBe(true);
    expect(r.activeRepl).toBe("python");
    const last = setCalls(pi).at(-1)!;
    expect(last).toContain("polyrepl");
  });

  it("RF-140 (RF-99): only polyrepl active -> no-op (default already in effect)", () => {
    const pi = makePi(["read", "bash", "polyrepl"]);
    const r = ensureDefaultRepl(pi);
    expect(r.changed).toBe(false);
    expect((pi.setActiveTools as unknown as Mock).mock.calls.length).toBe(0);
    expect(r.activeRepl).toBe("python");
  });

  it("RF-140 (RF-99): idempotent -> calling twice in a row produces no further mutations", () => {
    const pi = makePi(["read", "bash"]);
    ensureDefaultRepl(pi); // first call activates
    ensureDefaultRepl(pi); // second call should be no-op
    expect((pi.setActiveTools as unknown as Mock).mock.calls.length).toBe(1);
    const last = setCalls(pi).at(-1)!;
    expect(last).toContain("polyrepl");
  });
});
