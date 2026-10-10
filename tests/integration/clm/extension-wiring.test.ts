// tests/integration/clm/extension-wiring.test.ts
// RF-W-CLM-* + RNF-W-CLM-*: verify the pi-clm port is actually wired into the
// polyrepl extension at runtime — not only exercised by isolated unit tests.
//
// RED-first. After this test is added, the implementation in src/index.ts must
// call installClmExtension(pi) (gated on isClmEnabled()) so that the three
// CLM tools and the /polyrepl clm command are registered with pi.

import { afterEach, describe, expect, it } from "vitest";
import polyreplExtension from "../../../src/index.js";

afterEach(() => {
  delete process.env.POLYREPL_CLM;
});

// -----------------------------------------------------------------------------
// Mock that tracks every registerTool / registerCommand / on call so the test
// can assert what polyreplExtension actually wired in. Unlike makeFakePi in
// runtime-wiring.test.ts, this one records the command names so we can prove
// the /polyrepl clm command is registered.
// -----------------------------------------------------------------------------
function makeSpyPi() {
  const tools: Array<{ name: string }> = [];
  const commands: string[] = [];
  const hooks = new Map<string, Array<(p: unknown) => Promise<unknown> | unknown>>();
  const pi: any = {
    registerTool: (t: { name: string }) => { tools.push({ name: t.name }); },
    registerCommand: (name: string) => { commands.push(name); },
    on: (event: string, handler: (p: unknown) => Promise<unknown> | unknown) => {
      const arr = hooks.get(event) ?? [];
      arr.push(handler);
      hooks.set(event, arr);
    },
    // Minimal session_start surface for the inline CLM rehydration hook.
    sessionManager: { getBranch: () => [] },
    // The session_start hook in src/index.ts calls deactivateBuiltins(pi);
    // provide the minimum surface it needs.
    getActiveTools: () => tools.map((t) => t.name),
    getAllTools: () => tools.map((name) => ({ name, sourceInfo: { source: "extension" } })),
    setActiveTools: (_names: string[]) => undefined,
  };
  return { pi, tools, commands, hooks };
}

describe("RF-W-CLM: installClmExtension is wired into polyreplExtension", () => {
  it("RF-W-CLM-1: registers live_context_annotate tool when CLM is ON", () => {
    const spy = makeSpyPi();
    polyreplExtension(spy.pi);
    expect(spy.tools.map((t) => t.name)).toContain("live_context_annotate");
  });

  it("RF-W-CLM-2: registers live_context_recall tool when CLM is ON", () => {
    const spy = makeSpyPi();
    polyreplExtension(spy.pi);
    expect(spy.tools.map((t) => t.name)).toContain("live_context_recall");
  });

  it("RF-W-CLM-3: registers the /polyrepl clm command when CLM is ON", () => {
    const spy = makeSpyPi();
    polyreplExtension(spy.pi);
    expect(spy.commands).toContain("clm");
  });

  it("RNF-W-CLM-1: live_context tool is registered exactly once (no double-registration)", () => {
    const spy = makeSpyPi();
    polyreplExtension(spy.pi);
    const lcRegistrations = spy.tools.filter((t) => t.name === "live_context");
    expect(lcRegistrations.length).toBe(1);
  });

  it("RNF-W-CLM-2: all three CLM tools + the clm command are present when CLM is ON", () => {
    const spy = makeSpyPi();
    polyreplExtension(spy.pi);
    const toolNames = spy.tools.map((t) => t.name);
    expect(toolNames).toEqual(expect.arrayContaining([
      "live_context",
      "live_context_annotate",
      "live_context_recall",
    ]));
    expect(spy.commands).toContain("clm");
  });
});

describe("RF-W-CLM: installClmExtension is gated on isClmEnabled()", () => {
  it("does NOT register live_context_annotate / live_context_recall / clm when POLYREPL_CLM=off", () => {
    process.env.POLYREPL_CLM = "off";
    const spy = makeSpyPi();
    polyreplExtension(spy.pi);
    const toolNames = spy.tools.map((t) => t.name);
    expect(toolNames).not.toContain("live_context_annotate");
    expect(toolNames).not.toContain("live_context_recall");
    expect(spy.commands).not.toContain("clm");
  });

  it("does NOT register live_context when POLYREPL_CLM=off (existing RF-W1 contract preserved)", () => {
    process.env.POLYREPL_CLM = "off";
    const spy = makeSpyPi();
    polyreplExtension(spy.pi);
    const toolNames = spy.tools.map((t) => t.name);
    expect(toolNames).not.toContain("live_context");
  });
});
