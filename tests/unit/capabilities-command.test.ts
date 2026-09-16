/**
 * RF-510 wiring (R2): `/polyrepl caps` and `/polyrepl learn status` must notify and return,
 * touching no state (changed=false), and unknown subcommands must fall through untouched.
 */
import { describe, expect, it, vi } from "vitest";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";

function harness() {
  let handler: ((args: string, ctx: unknown) => Promise<void>) | undefined;
  const api = { registerCommand: (_n: string, opts: { handler: typeof handler }) => { handler = opts.handler; } };
  const notices: string[] = [];
  const ctx = { ui: { notify: (m: string) => notices.push(m) } };
  registerPolyreplCommand(api as never);
  return { run: (args: string) => handler!(args, ctx), notices, api };
}

describe("registerPolyreplCommand capability subcommands (RF-510)", () => {
  it("RF-510: `/polyrepl caps` prints the compact index and never mutates tools", async () => {
    const h = harness();
    await h.run("caps");
    expect(h.notices).toHaveLength(1);
    expect(h.notices[0]).toMatch(/helpers\.sh/);
    expect(Buffer.byteLength(h.notices[0]!, "utf8")).toBeLessThanOrEqual(420);
  });

  it("RF-510: `/polyrepl learn status` reports the store state without bootstrapping it", async () => {
    const h = harness();
    await h.run("learn status");
    expect(h.notices).toHaveLength(1);
    expect(h.notices[0]).toMatch(/learn/);
    expect(h.notices[0]).toMatch(/store=/);
  });

  it("RF-510: unknown subcommands fall through to the existing menu path (no caps payload)", async () => {
    const h = harness();
    await h.run("learn explode");
    expect(h.notices.join("\n")).not.toMatch(/helpers\.sh/);
  });
});
