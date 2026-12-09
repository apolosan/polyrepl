// RF-OC-CLM-01..05 (P3): OpenCode's `context` hook feeds pi's `context` event (CLM snapshot + mirror
// of THAT session), the `compaction` hook makes the curated CLM document the checkpoint summary
// (full parity with pi's session_before_compact override), and the session's model drives the
// RLM sub-LLM through `ctx.experimental.generate.text`. Only the OpenCode context is faked.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createOpenCodeHost } from "../../../src/opencode/plugin.js";
import { clmSessionId, getClmSnapshotForSession } from "../../../src/clm/live-context-tool.js";
import { rememberLanguage } from "../../../src/tools/polyrepl.js";
import { rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { killAllJsReplForTests } from "../../../src/tools/jsrepl.js";
import { useReplScriptMode } from "../../helpers/repl-script-mode.js";
import { rmrf } from "../../helpers/tmpdir.js";

function fakeOpenCode(directory: string, generate?: (i: any) => Promise<any>) {
  const hooks = new Map<string, Array<(e: any) => unknown>>();
  const commands = new Map<string, any>();
  const reg = (d: string) => async (n: string, cb: (e: any) => unknown) => { hooks.set(`${d}.${n}`, [...(hooks.get(`${d}.${n}`) ?? []), cb]); return {}; };
  const ctx = {
    location: { directory },
    tool: { transform: async (cb: any) => { cb({ add: () => undefined }); return {}; }, hook: reg("tool") },
    command: { transform: async (cb: any) => { cb({ add: (c: any) => commands.set(c.name, c) }); return {}; } },
    session: { synthetic: async () => ({}), hook: reg("session") },
    permission: { hook: reg("permission") },
    ...(generate ? { experimental: { generate: { text: generate } } } : {}),
  };
  const fire = async (k: string, e: any) => { for (const h of hooks.get(k) ?? []) await h(e); return e; };
  const msgs = (...pairs: Array<[string, string]>) => pairs.map(([role, text]) => ({ role, content: [{ type: "text", text }] }));
  const context = (sessionID: string, messages: unknown[], model = { providerID: "anthropic", id: "claude-oc" }) =>
    fire("session.context", { sessionID, agent: "build", model, system: [], messages, options: {}, tools: {} });
  const compaction = (sessionID: string, messages: unknown[]) =>
    fire("session.compaction", { sessionID, agent: "build", model: { providerID: "anthropic", id: "claude-oc" }, system: [], messages, options: {}, tools: {}, result: undefined as any });
  const command = (text: string, sessionID = "ses_c") => commands.get("polyrepl").execute({ sessionID, prompt: { text }, delivery: "steer" });
  return { ctx, fire, msgs, context, compaction, command };
}

const roots: string[] = [];
const cleanups: Array<() => unknown> = [];
let root = "";
const prevRlm = process.env.LUAREPL_RLM;
const sidFor = (host: Awaited<ReturnType<typeof createOpenCodeHost>>) => clmSessionId(host.shim.ctx() as never);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-oc-clm-"));
  roots.push(root);
  useReplScriptMode(root);
  rememberLearningActive(false, root);
  rememberLanguage("js", root);
  process.env.LUAREPL_RLM = "0";
});
afterEach(() => { if (prevRlm === undefined) delete process.env.LUAREPL_RLM; else process.env.LUAREPL_RLM = prevRlm; });
afterAll(async () => {
  for (const c of cleanups) await c();
  killAllJsReplForTests();
  for (const r of roots) rmrf(r);
});

async function boot(generate?: (i: any) => Promise<any>) {
  const oc = fakeOpenCode(root, generate);
  const host = await createOpenCodeHost(oc.ctx as never);
  cleanups.push(host.cleanup);
  return { oc, host };
}

describe("RF-OC-CLM: CLM over OpenCode's request hooks", () => {
  it("RF-OC-CLM-01: the context hook hands pi's `context` event the conversation as pi messages (user/assistant text; tool calls labelled)", async () => {
    const { oc, host } = await boot();
    const seen: any[] = [];
    host.shim.api.on("context", (ev: any) => { seen.push(ev.messages); });
    await oc.context("ses_1", [
      { role: "system", content: [{ type: "text", text: "sys" }] },
      { role: "user", content: [{ type: "text", text: "hello-oc" }] },
      { role: "assistant", content: [{ type: "text", text: "on it" }, { type: "tool-call", name: "polyrepl", id: "c1", input: {} }] },
      { role: "tool", content: [{ type: "tool-result", id: "c1", result: { type: "text", value: "x" } }] },
    ]);
    const last = seen.at(-1);
    expect(last.map((m: any) => m.role)).toEqual(["user", "assistant"]);
    expect(last[0].content).toEqual([{ type: "text", text: "hello-oc" }]);
    expect(last[1].content.map((p: any) => p.text).join("")).toBe("on it[tool_use polyrepl]");
    for (const m of last) expect(typeof m.timestamp).toBe("number");
  });

  it("RF-OC-CLM-02: the CLM snapshot of THAT session is built from the conversation; another session's stays separate", async () => {
    const { oc, host } = await boot();
    await oc.context("ses_a", oc.msgs(["user", "alpha-unique-text"], ["assistant", "ack-a"]));
    const sidA = sidFor(host);
    await oc.context("ses_b", oc.msgs(["user", "beta-unique-text"], ["assistant", "ack-b"]));
    const sidB = sidFor(host);
    expect(sidA).not.toBe(sidB);
    expect(getClmSnapshotForSession(sidA)?.text).toContain("alpha-unique-text");
    expect(getClmSnapshotForSession(sidA)?.text).not.toContain("beta-unique-text");
    expect(getClmSnapshotForSession(sidB)?.text).toContain("beta-unique-text");
  });

  it("RF-OC-CLM-03: with CLM on, compaction records the curated CLM document as the checkpoint summary (no model call)", async () => {
    const { oc } = await boot();
    const conv = oc.msgs(["user", "gamma-keep-me"], ["assistant", "noted"]);
    await oc.context("ses_g", conv);
    const e = await oc.compaction("ses_g", conv);
    expect(typeof e.result?.summary).toBe("string");
    expect(e.result.summary).toContain("gamma-keep-me");
  });

  it("RF-OC-CLM-04: with `/polyrepl clm off` OpenCode's own compaction runs untouched", async () => {
    const { oc } = await boot();
    await oc.command("clm off");
    const conv = oc.msgs(["user", "delta"], ["assistant", "ok"]);
    await oc.context("ses_d", conv);
    expect((await oc.compaction("ses_d", conv)).result).toBeUndefined();
  });

  it("RF-OC-CLM-04b: a session with no CLM snapshot yet is never given an empty summary", async () => {
    const { oc } = await boot();
    expect((await oc.compaction("ses_empty", [])).result).toBeUndefined();
  });
});

describe("RF-OC-SUBLLM-06: the RLM sub-LLM uses OpenCode's generate API with the session's model", () => {
  it("RF-OC-SUBLLM-06: once a model call was seen, ctx.modelRegistry routes to experimental.generate.text with that model", async () => {
    delete process.env.LUAREPL_RLM;
    const calls: any[] = [];
    const { oc, host } = await boot(async (i) => { calls.push(i); return { text: "from-opencode" }; });
    await oc.context("ses_m", oc.msgs(["user", "hi"]), { providerID: "openai", id: "gpt-oc" });
    const c = host.shim.ctx() as any;
    const r = await c.modelRegistry.complete(c.model, { systemPrompt: "s", messages: [{ role: "user", content: "q" }] });
    expect(r.content).toEqual([{ type: "text", text: "from-opencode" }]);
    expect(calls.at(-1).model).toEqual({ providerID: "openai", id: "gpt-oc" });
  });

  it("RF-OC-SUBLLM-06b: LUAREPL_RLM=0 disables the sub-LLM entirely", async () => {
    const { host } = await boot(async () => ({ text: "never" }));
    expect((host.shim.ctx() as any).modelRegistry).toBeUndefined();
  });
});
