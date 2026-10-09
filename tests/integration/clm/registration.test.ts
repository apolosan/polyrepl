// tests/integration/clm/registration.test.ts
// RF-W1: pi.registerTool(liveContextTool) — tool must appear in LLM toolset.
import { describe, expect, it } from "vitest";
import polyreplExtension from "../../../src/index.js";

describe("clm/registration (RF-W1)", () => {
  it("registers live_context tool with pi when CLM is ON (default)", () => {
    const registered: string[] = [];
    const pi = {
      registerTool: (t: { name: string }) => registered.push(t.name),
      registerCommand: () => {},
      on: () => {},
    } as any;
    delete process.env.POLYREPL_CLM; // default = ON after user instruction 2026-10
    polyreplExtension(pi);
    expect(registered).toContain("live_context");
  });

  it("does NOT register live_context when POLYREPL_CLM=off (explicit opt-out)", () => {
    const registered: string[] = [];
    const pi = {
      registerTool: (t: { name: string }) => registered.push(t.name),
      registerCommand: () => {},
      on: () => {},
    } as any;
    process.env.POLYREPL_CLM = "off";
    try {
      polyreplExtension(pi);
      expect(registered).not.toContain("live_context");
    } finally {
      delete process.env.POLYREPL_CLM;
    }
  });
});
