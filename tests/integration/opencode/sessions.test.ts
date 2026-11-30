// RF-OC-09: one OpenCode server process serves every session of a location through ONE plugin
// instance. Hooks of two sessions interleave across awaits, so the session id, the notices raised by
// pi handlers and pi's queued messages must follow the session that produced them — never "the latest
// hook". Only the OpenCode plugin context is faked; extension and shim are real.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createOpenCodeHost } from "../../../src/opencode/plugin.js";
import { rememberLanguage } from "../../../src/tools/polyrepl.js";
import { rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { killAllJsReplForTests } from "../../../src/tools/jsrepl.js";
import { useReplScriptMode } from "../../helpers/repl-script-mode.js";
import { rmrf } from "../../helpers/tmpdir.js";

type Hook = (e: any) => unknown;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fakeOpenCode(directory: string) {
  const hooks = new Map<string, Hook[]>();
  const synthetic: Array<{ sessionID: string; text: string }> = [];
  const reg = (domain: string) => async (name: string, cb: Hook) => {
    hooks.set(`${domain}.${name}`, [...(hooks.get(`${domain}.${name}`) ?? []), cb]);
    return {};
  };
  const ctx = {
    location: { directory },
    tool: { transform: async (cb: any) => { cb({ add: () => undefined }); return {}; }, hook: reg("tool") },
    command: { transform: async (cb: any) => { cb({ add: () => undefined }); return {}; } },
    session: { synthetic: async (i: any) => { synthetic.push(i); return {}; }, hook: reg("session") },
  };
  const fire = async (k: string, e: any) => { for (const h of hooks.get(k) ?? []) await h(e); return e; };
  const prompt = (sessionID: string) => fire("session.prompt", { sessionID, prompt: { text: "go" } });
  const systemOf = async (sessionID: string) =>
    ((await fire("session.context", { sessionID, system: [], messages: [], tools: {} })).system as Array<{ text: string }>).map((s) => s.text).join("\n");
  const idle = (sessionID: string) => fire("session.experimental.idle", { sessionID });
  return { ctx, synthetic, prompt, systemOf, idle };
}

const roots: string[] = [];
const cleanups: Array<() => unknown> = [];
let oc: ReturnType<typeof fakeOpenCode>;
let host: Awaited<ReturnType<typeof createOpenCodeHost>>;
const prevRlm = process.env.LUAREPL_RLM;

beforeAll(() => { process.env.LUAREPL_RLM = "0"; });
beforeEach(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-oc-sessions-"));
  roots.push(root);
  useReplScriptMode(root);
  rememberLearningActive(false, root);
  rememberLanguage("js", root);
  oc = fakeOpenCode(root);
  host = await createOpenCodeHost(oc.ctx as never);
  cleanups.push(host.cleanup);
});
afterAll(async () => {
  for (const c of cleanups) await c();
  killAllJsReplForTests();
  for (const r of roots) rmrf(r);
  if (prevRlm === undefined) delete process.env.LUAREPL_RLM; else process.env.LUAREPL_RLM = prevRlm;
});

/** A pi handler that runs only for `sid`, after `delayMs`, so the other session's hook interleaves. */
function onSession(sid: string, delayMs: number, fn: (c: any) => void) {
  host.shim.api.on("before_agent_start", async (e: any, c: any) => {
    if (e.sessionId !== sid) return undefined;
    await sleep(delayMs);
    fn(c);
    return undefined;
  });
}

describe("RF-OC-09: concurrent sessions in one server do not mix session ids, notices or queued messages", () => {
  it("RF-OC-09a: a handler still running for session A reads A's id after session B's prompt hook has started", async () => {
    const seen: Record<string, string> = {};
    onSession("ses_a", 60, (c) => { seen.ses_a = c.sessionManager.getSessionId(); });
    onSession("ses_b", 10, (c) => { seen.ses_b = c.sessionManager.getSessionId(); });
    await Promise.all([oc.prompt("ses_a"), sleep(5).then(() => oc.prompt("ses_b"))]);
    expect(seen).toEqual({ ses_a: "ses_a", ses_b: "ses_b" });
  });

  it("RF-OC-09b: a notice raised while A's and B's prompt hooks overlap reaches A's system context only", async () => {
    onSession("ses_a", 40, (c) => c.ui.notify("notice-for-A"));
    onSession("ses_b", 90, (c) => c.ui.notify("notice-for-B"));
    await Promise.all([oc.prompt("ses_a"), sleep(5).then(() => oc.prompt("ses_b"))]);
    const [a, b] = [await oc.systemOf("ses_a"), await oc.systemOf("ses_b")];
    expect(a).toContain("notice-for-A");
    expect(a).not.toContain("notice-for-B");
    expect(b).toContain("notice-for-B");
    expect(b).not.toContain("notice-for-A");
  });

  it("RF-OC-09c: messages queued by session A (plain and triggerTurn) are delivered on A's idle, never on B's", async () => {
    let sent = false;
    onSession("ses_a", 0, () => {
      if (sent) return;
      sent = true;
      host.shim.api.sendMessage("queued-for-A");
      host.shim.api.sendMessage("wake-A", { triggerTurn: true });
    });
    await oc.prompt("ses_a");
    await oc.idle("ses_b");
    expect(oc.synthetic).toEqual([]);
    await oc.prompt("ses_b");
    expect(await oc.systemOf("ses_b")).not.toContain("queued-for-A");
    await oc.idle("ses_a");
    expect(oc.synthetic).toEqual([{ sessionID: "ses_a", text: "wake-A" }]);
    await oc.prompt("ses_a");
    expect(await oc.systemOf("ses_a")).toContain("queued-for-A");
  });
});
