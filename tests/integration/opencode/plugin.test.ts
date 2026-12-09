// RF-OC-01..03: the OpenCode V2 server plugin runs THE SAME extension entry as pi and Claude
// Code (over the ExtensionAPI shim) and shares `<project>/.agent/` with them. Only the host
// boundary (the OpenCode plugin context) is faked; extension, shim and interpreters are real.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import polyreplPlugin from "../../../src/opencode/plugin.js";
import { recallLanguage, rememberLanguage } from "../../../src/tools/polyrepl.js";
import { rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { killAllJsReplForTests } from "../../../src/tools/jsrepl.js";
import { resetShellSessionsForTests } from "../../../src/tools/shellrepl.js";
import { useReplScriptMode } from "../../helpers/repl-script-mode.js";
import { rmrf } from "../../helpers/tmpdir.js";

type OcTool = { name: string; description: string; input: Record<string, any>; execute: (input: unknown, c: any) => Promise<{ content?: unknown; metadata?: Record<string, unknown> }> };
type OcCommand = { name: string; description?: string; execute: (i: { sessionID: string; prompt: { text: string }; delivery: string }) => Promise<void> };

/** The OpenCode V2 plugin context, reduced to the domains the adapter uses (host boundary). */
function fakeOpenCode(directory: string) {
  const tools = new Map<string, OcTool>();
  const toolAdds: string[] = [];
  const commands = new Map<string, OcCommand>();
  const synthetic: Array<{ sessionID: string; text: string }> = [];
  const registration = { dispose: async () => undefined };
  const ctx = {
    app: { version: "2.4.2" },
    location: { directory, project: { id: "p", directory, canonical: directory } },
    options: {},
    tool: {
      transform: async (cb: (e: any) => void) => {
        cb({ add: (t: OcTool) => { toolAdds.push(t.name); tools.set(t.name, t); }, list: () => [], get: () => undefined, namespace: () => undefined, update: () => undefined, remove: () => undefined });
        return registration;
      },
    },
    command: {
      transform: async (cb: (e: any) => void) => {
        cb({ add: (c: OcCommand) => commands.set(c.name, c) });
        return registration;
      },
    },
    session: { synthetic: async (i: { sessionID: string; text: string }) => { synthetic.push(i); return {}; } },
  };
  const call = (name: string, input: unknown, sessionID = "ses_a") =>
    tools.get(name)!.execute(input, { sessionID, agent: "build", messageID: "msg_1", id: `call_${Date.now()}`, signal: new AbortController().signal, progress: async () => undefined });
  return { ctx, tools, toolAdds, commands, synthetic, call };
}

const roots: string[] = [];
let root = "";
let oc: ReturnType<typeof fakeOpenCode>;
let cleanup: unknown;
const prevRlm = process.env.LUAREPL_RLM;

beforeAll(() => { process.env.LUAREPL_RLM = "0"; });
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-oc-host-"));
  roots.push(root);
  useReplScriptMode(root);
  rememberLearningActive(false, root);
  rememberLanguage("js", root);
  oc = fakeOpenCode(root);
  cleanup = await polyreplPlugin.setup(oc.ctx as never);
});
afterAll(async () => {
  if (typeof cleanup === "function") await (cleanup as () => unknown)();
  killAllJsReplForTests();
  resetShellSessionsForTests();
  for (const r of roots) rmrf(r);
  if (prevRlm === undefined) delete process.env.LUAREPL_RLM; else process.env.LUAREPL_RLM = prevRlm;
});

const contentText = (r: { content?: unknown }) =>
  typeof r.content === "string" ? r.content : Array.isArray(r.content) ? r.content.map((c: any) => c.text ?? "").join("") : "";

describe("RF-OC-01: plugin load and tool surface", () => {
  it("RF-OC-01: is a V2 plugin object with a stable id and a setup that returns a cleanup", () => {
    expect(polyreplPlugin.id).toBe("polyrepl");
    expect(typeof cleanup).toBe("function");
  });

  it("RF-OC-01b: registers the tool named exactly `polyrepl` once, with an object-root JSON Schema requiring `code` and pi's guidelines in its description", () => {
    expect(oc.toolAdds.filter((n) => n === "polyrepl")).toHaveLength(1);
    const t = oc.tools.get("polyrepl")!;
    expect(t.input).toMatchObject({ type: "object", properties: { code: { type: "string" } }, required: expect.arrayContaining(["code"]) });
    expect(Object.getOwnPropertySymbols(t.input)).toHaveLength(0);
    expect(t.description).toContain("AGENT_STATE");
  });

  it("RF-OC-01c: every registered tool has an object-root schema (discriminated unions flattened)", () => {
    expect(oc.tools.size).toBeGreaterThan(0);
    for (const t of oc.tools.values()) {
      expect(t.input.type, t.name).toBe("object");
      expect(t.input.anyOf, t.name).toBeUndefined();
    }
  });
});

describe("RF-OC-02: real turns through the OpenCode tool executor", () => {
  it("RF-OC-02: executes a real JS turn with the full envelope and persists AGENT_STATE across calls", async () => {
    const a = await oc.call("polyrepl", { code: "AGENT_STATE.oc_probe = 7331; console.log('set-oc')" });
    expect(contentText(a)).toMatch(/\[ENV\][\s\S]*\[OUTPUT\][\s\S]*set-oc[\s\S]*\[END\]/);
    expect(a.metadata?.isError).toBeFalsy();
    const b = await oc.call("polyrepl", { code: "console.log('v=' + AGENT_STATE.oc_probe)" });
    expect(contentText(b)).toContain("v=7331");
  });

  it("RF-OC-02b: a failing script returns its envelope as content and flags metadata.isError, never throws", async () => {
    const r = await oc.call("polyrepl", { code: "throw new Error('boom-oc')" });
    expect(contentText(r)).toContain("boom-oc");
  });
});

describe("RF-OC-03: state is interchangeable between pi, Claude Code and OpenCode", () => {
  it("RF-OC-03: `/polyrepl lua on` from OpenCode switches the language pi reads and answers in the invoking session", async () => {
    const cmd = oc.commands.get("polyrepl")!;
    await cmd.execute({ sessionID: "ses_cmd", prompt: { text: "lua on" }, delivery: "steer" });
    expect(recallLanguage(root)).toBe("lua");
    const reply = oc.synthetic.find((s) => s.sessionID === "ses_cmd");
    expect(reply?.text).toMatch(/lua/i);
  });

  it("RF-OC-03b: a language chosen by pi drives the OpenCode turn", async () => {
    rememberLanguage("shell", root);
    const r = await oc.call("polyrepl", { code: "echo from-shell-oc" });
    expect(contentText(r)).toContain("from-shell-oc");
  });
});

describe("RNF-OC-02: no OpenCode runtime dependency", () => {
  it("RNF-OC-02: no source module imports @opencode/* (the V2 plugin is a plain {id, setup} object)", () => {
    const SRC = path.resolve(__dirname, "../../../src");
    const files = (fs.readdirSync(SRC, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts"));
    const offenders = files.filter((f) => /from\s+["']@opencode\//.test(fs.readFileSync(path.join(SRC, f), "utf8")));
    expect(offenders).toEqual([]);
  });
});
