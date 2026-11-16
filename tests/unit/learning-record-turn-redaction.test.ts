// tests/unit/learning-record-turn-redaction.test.ts
//
// RF-3106 (+ RNF-12 / RF-2004 / RF-1115 regression net): a credential typed into a turn must never
// leave the host on the learner path. The learner persists the env/action narratives into
// `.agent/learning/` and can echo them back in [RECOMMENDED_ACTIONS]; when no sub-LLM [CONTEXT]
// exists the action narrative IS the raw script. Both transports are covered: the legacy CLI argv
// (also visible in `ps`) and the warm-channel request.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  actionTextForTurn, runRecommendCli, runRecordTurnCli, type LearnerExecute,
} from "../../src/repl/learning-v3.js";
import type { LearnerRequest, LearnerTurnChannel } from "../../src/repl/learner-channel.js";

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-redact-")); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

function recorder() {
  const argvs: string[][] = [];
  const execute: LearnerExecute = (_cmd, argv) => { argvs.push(argv); return '{"ok":true}\n'; };
  return { argvs, execute };
}
function channelRecorder() {
  const requests: LearnerRequest[] = [];
  const channel: LearnerTurnChannel = {
    request: async (req) => { requests.push(req); return { ok: true, result: { ok: true } }; },
  };
  return { requests, channel };
}
const argOf = (argv: string[], flag: string): string | undefined => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
};

const SECRETS: Array<[string, string, string]> = [
  ["a Bearer token", "requests.get(u, headers={'Authorization': 'Bearer abcDEF123456789xyz.tok'})", "abcDEF123456789xyz.tok"],
  ["an sk- API key", "client = OpenAI(api_key='sk-live-ABCDEFGHIJKLMNOP1234')", "sk-live-ABCDEFGHIJKLMNOP1234"],
  ["an AWS access key id", "boto3.client('s3', aws_access_key_id='AKIAIOSFODNN7EXAMPLE')", "AKIAIOSFODNN7EXAMPLE"],
  ["a password assignment", "db.connect(user='app', password=Hunter2Secret!)", "Hunter2Secret!"],
  ["an api_key assignment", "cfg = {api_key: 'abcdefghijklmnopqrstu12345'}", "abcdefghijklmnopqrstu12345"],
  ["a PEM private key", "k='-----BEGIN RSA PRIVATE KEY-----\nMIIBogIBAAJBALRiMLAH\n-----END RSA PRIVATE KEY-----'", "MIIBogIBAAJBALRiMLAH"],
];

describe("RF-3106 record-turn redaction — legacy CLI argv", () => {
  it.each(SECRETS)("RF-3106: %s in the raw-script action fallback never reaches the argv", (_l, script, secret) => {
    const { argvs, execute } = recorder();
    runRecordTurnCli(root, "env", actionTextForTurn(undefined, script), 5, "t1", { execute, env: {} });
    expect(argvs).toHaveLength(1);
    expect(argvs[0]!.join("\u0000")).not.toContain(secret);
    expect(argOf(argvs[0]!, "--action-text")).toMatch(/^executed script: .*REDACTED/);
  });

  it.each(SECRETS)("RF-3106: %s inside the environment narrative never reaches the argv", (_l, text, secret) => {
    const { argvs, execute } = recorder();
    runRecordTurnCli(root, `cwd=/p; last error: ${text}`, "action", 5, undefined, { execute, env: {} });
    expect(argOf(argvs[0]!, "--env-text")).not.toContain(secret);
  });

  it("RF-3106: a sub-LLM [CONTEXT] narrative that quotes a token is redacted as well", () => {
    const { argvs, execute } = recorder();
    runRecordTurnCli(root, "env", actionTextForTurn("Called the API with Bearer qwertyuiop123456", "x"), 3, undefined, { execute, env: {} });
    expect(argOf(argvs[0]!, "--action-text")).toBe("Called the API with Bearer [REDACTED]");
  });

  it("RF-3106: redaction is deterministic, so identical secret-bearing turns stay ONE content-addressed action", () => {
    const { argvs, execute } = recorder();
    const action = actionTextForTurn(undefined, SECRETS[0]![1]);
    runRecordTurnCli(root, "env", action, 1, undefined, { execute, env: {} });
    runRecordTurnCli(root, "env", action, 1, undefined, { execute, env: {} });
    expect(argOf(argvs[0]!, "--action-text")).toBe(argOf(argvs[1]!, "--action-text"));
  });

  it("RF-3106: the recommend query is redacted the same way, so it matches the stored (redacted) narratives", () => {
    const { argvs, execute } = recorder();
    runRecommendCli(root, "token Bearer abcDEF123456789xyz.tok in env", undefined, { execute, env: {} });
    expect(argOf(argvs[0]!, "--env-text")).toBe("token Bearer [REDACTED] in env");
  });

  // ---- regression net (green before and after) ----

  it("RF-2004: secret-free narratives are forwarded byte-identical (redaction is not a rewrite)", () => {
    const { argvs, execute } = recorder();
    const action = actionTextForTurn(undefined, "for i in range(3):\n    print(i * 2)  # résumé ✓");
    runRecordTurnCli(root, "situation: lua 5.5, cwd /tmp/x", action, -4, "turn-9", { execute, env: {} });
    expect(argOf(argvs[0]!, "--env-text")).toBe("situation: lua 5.5, cwd /tmp/x");
    expect(argOf(argvs[0]!, "--action-text")).toBe("executed script: for i in range(3): print(i * 2) # résumé ✓");
    expect(argOf(argvs[0]!, "--turn")).toBe("turn-9");
    expect(argOf(argvs[0]!, "--score")).toBe("-4");
  });

  it("RF-2004: a missing score still short-circuits before any transport sees the text", () => {
    const { argvs, execute } = recorder();
    expect(runRecordTurnCli(root, "env", "Bearer abcDEF123456789xyz", undefined, undefined, { execute, env: {} })).toBeUndefined();
    expect(argvs).toHaveLength(0);
  });

  it("RF-1115: the tool-call label and the content-addressed excerpt of actionTextForTurn are unchanged", () => {
    expect(actionTextForTurn(undefined, "  {\"tool\":\"read\"}  ", "tool")).toBe('tool call: {"tool":"read"}');
    expect(actionTextForTurn("(context unavailable)", "a  b")).toBe("executed script: a b");
    expect(actionTextForTurn(undefined, "   ")).toBe("");
  });
});

describe("RF-3106 record-turn redaction — warm channel request", () => {
  it.each(SECRETS)("RF-3106: %s never reaches the channel request", async (_l, script, secret) => {
    const { requests, channel } = channelRecorder();
    await runRecordTurnCli(root, `env ${script}`, actionTextForTurn(undefined, script), 2, "t", { channel });
    expect(requests).toHaveLength(1);
    expect(JSON.stringify(requests[0])).not.toContain(secret);
  });

  it("RF-2004: a secret-free request carries the narratives verbatim", async () => {
    const { requests, channel } = channelRecorder();
    await runRecordTurnCli(root, "env ok", "action ok", 7, "t7", { channel });
    expect(requests[0]).toMatchObject({ op: "record-turn", envText: "env ok", actionText: "action ok", score: 7, turn: "t7" });
  });
});
