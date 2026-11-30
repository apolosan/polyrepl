// RF-CC-LLM-01..08: the Claude Code sub-LLM registry. It satisfies the same
// `HostRegistryLike.complete()` contract the pi host offers, so the RLM narratives
// ([REFLECTION]/[CONTEXT]/[SITUATION]/[GOAL]) run identically under both hosts.
// Provider chain (ADR 0026): ANTHROPIC_API_KEY -> `claude -p` -> clear error.
// Real processes and a real HTTP server — nothing in the layer under test is mocked.
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createClaudeCodeRegistry, claudeCodeModel } from "../../../src/claude/llm-registry.js";
import { rmrf } from "../../helpers/tmpdir.js";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-llm-")); });
afterEach(() => rmrf(dir));

/** A fake `claude` executable: records argv/env/stdin, then behaves per MODE. */
function fakeClaude(mode: "ok" | "fail" | "hang" | "bad-json"): string {
  const bin = path.join(dir, "claude");
  fs.writeFileSync(bin, `#!/usr/bin/env node
const fs = require("fs");
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  fs.writeFileSync(${JSON.stringify(path.join(dir, "call.json"))}, JSON.stringify({ argv: process.argv.slice(2), subllm: process.env.POLYREPL_SUBLLM, stdin: input }));
  const mode = ${JSON.stringify(mode)};
  if (mode === "fail") { process.stderr.write("auth expired"); process.exit(1); }
  if (mode === "hang") { setInterval(() => {}, 1000); return; }
  if (mode === "bad-json") { process.stdout.write("not json"); return; }
  process.stdout.write(JSON.stringify({ type: "result", is_error: false, result: "ECHO:" + input.length, usage: { input_tokens: 11, output_tokens: 7 } }));
});
`, { mode: 0o755 });
  return bin;
}

const call = () => JSON.parse(fs.readFileSync(path.join(dir, "call.json"), "utf8"));
const ctx = (text: string, system?: string) => ({
  ...(system ? { systemPrompt: system } : {}),
  messages: [{ role: "user", content: text, timestamp: 1 }],
});
const textOf = (m: { content: Array<{ type: string; text?: string }> }) =>
  m.content.filter((c) => c.type === "text").map((c) => c.text).join("");

describe("RF-CC-LLM: claude -p headless provider", () => {
  it("RF-CC-LLM-01: returns the CLI result as an assistant text message with usage", async () => {
    const reg = createClaudeCodeRegistry({ env: {}, claudeBin: fakeClaude("ok") })!;
    const msg = await reg.complete(claudeCodeModel({}), ctx("hello world") as never);
    expect(msg.role).toBe("assistant");
    expect(msg.stopReason).toBe("stop");
    expect(textOf(msg as never)).toMatch(/^ECHO:\d+$/);
    expect(msg.usage.input).toBe(11);
    expect(msg.usage.output).toBe(7);
  });

  it("RF-CC-LLM-02: isolates the child (no hooks, no MCP, no tools, no persistence) and marks it as sub-LLM", async () => {
    const reg = createClaudeCodeRegistry({ env: { POLYREPL_SUBLLM_MODEL: "claude-test-model" }, claudeBin: fakeClaude("ok") })!;
    await reg.complete(claudeCodeModel({ POLYREPL_SUBLLM_MODEL: "claude-test-model" }), ctx("q", "SYS-PROMPT") as never);
    const c = call();
    const argv: string[] = c.argv;
    expect(argv).toContain("-p");
    expect(argv[argv.indexOf("--model") + 1]).toBe("claude-test-model");
    expect(argv[argv.indexOf("--output-format") + 1]).toBe("json");
    expect(argv).toContain("--strict-mcp-config");
    expect(argv).toContain("--no-session-persistence");
    expect(argv[argv.indexOf("--tools") + 1]).toBe("");
    expect(JSON.parse(argv[argv.indexOf("--settings") + 1]!)).toMatchObject({ disableAllHooks: true });
    expect(argv[argv.indexOf("--system-prompt") + 1]).toBe("SYS-PROMPT");
    expect(c.subllm).toBe("1");
  });

  it("RF-CC-LLM-03: the prompt travels on stdin (never argv), so large/secret-looking prompts stay out of `ps`", async () => {
    const big = "x".repeat(200_000);
    const reg = createClaudeCodeRegistry({ env: {}, claudeBin: fakeClaude("ok") })!;
    await reg.complete(claudeCodeModel({}), ctx(big) as never);
    const c = call();
    expect(c.stdin).toContain(big);
    expect(c.argv.join(" ")).not.toContain("xxxxxxxxxx");
  });

  it.each([
    ["non-zero exit", "fail" as const, /auth expired/],
    ["non-JSON stdout", "bad-json" as const, /not json|parse/i],
  ])("RF-CC-LLM-04: %s yields stopReason=error with a diagnostic, never a throw", async (_l, mode, re) => {
    const reg = createClaudeCodeRegistry({ env: {}, claudeBin: fakeClaude(mode) })!;
    const msg = await reg.complete(claudeCodeModel({}), ctx("q") as never);
    expect(msg.stopReason).toBe("error");
    expect(msg.errorMessage).toMatch(re);
  });

  it("RF-CC-LLM-05: abort signal and timeoutMs both kill the child within the deadline", async () => {
    const reg = createClaudeCodeRegistry({ env: {}, claudeBin: fakeClaude("hang") })!;
    const ac = new AbortController();
    const t0 = Date.now();
    setTimeout(() => ac.abort(), 150);
    const aborted = await reg.complete(claudeCodeModel({}), ctx("q") as never, { signal: ac.signal });
    expect(aborted.stopReason).toBe("aborted");
    const timed = await reg.complete(claudeCodeModel({}), ctx("q") as never, { timeoutMs: 200 });
    expect(timed.stopReason).toBe("error");
    expect(timed.errorMessage).toMatch(/timeout/i);
    expect(Date.now() - t0).toBeLessThan(5000);
  });
});

describe("RF-CC-LLM: provider selection", () => {
  it("RF-CC-LLM-06: ANTHROPIC_API_KEY selects the direct Messages API (faster path) with the right wire shape", async () => {
    const seen: Array<{ headers: http.IncomingHttpHeaders; body: any }> = [];
    const server = http.createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => {
        seen.push({ headers: req.headers, body: JSON.parse(b) });
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ content: [{ type: "text", text: "API-OK" }], stop_reason: "end_turn", usage: { input_tokens: 3, output_tokens: 2 } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const env = { ANTHROPIC_API_KEY: "test-key", POLYREPL_ANTHROPIC_BASE_URL: base, POLYREPL_SUBLLM_MODEL: "claude-x" };
      const reg = createClaudeCodeRegistry({ env, claudeBin: fakeClaude("ok") })!;
      const msg = await reg.complete(claudeCodeModel(env), ctx("ping", "SYS") as never, { maxTokens: 321 });
      expect(textOf(msg as never)).toBe("API-OK");
      expect(fs.existsSync(path.join(dir, "call.json"))).toBe(false); // CLI never spawned
      expect(seen[0]!.headers["x-api-key"]).toBe("test-key");
      expect(seen[0]!.body).toMatchObject({ model: "claude-x", max_tokens: 321, system: "SYS", messages: [{ role: "user", content: "ping" }] });
    } finally {
      server.close();
    }
  });

  it("RF-CC-LLM-09: POLYREPL_SUBLLM_PROVIDER=claude-cli forces the CLI even when ANTHROPIC_API_KEY is set", async () => {
    const reg = createClaudeCodeRegistry({ env: { ANTHROPIC_API_KEY: "k", POLYREPL_ANTHROPIC_BASE_URL: "http://127.0.0.1:9", POLYREPL_SUBLLM_PROVIDER: "claude-cli" }, claudeBin: fakeClaude("ok") })!;
    const msg = await reg.complete(claudeCodeModel({}), ctx("q") as never);
    expect(textOf(msg as never)).toMatch(/^ECHO:/);
  });

  it("RF-CC-LLM-07: inside a sub-LLM child (POLYREPL_SUBLLM=1) no registry is built — recursion is impossible", () => {
    expect(createClaudeCodeRegistry({ env: { POLYREPL_SUBLLM: "1" }, claudeBin: fakeClaude("ok") })).toBeNull();
  });

  it("RF-CC-LLM-08: a missing claude binary without an API key reports a clear error", async () => {
    const reg = createClaudeCodeRegistry({ env: {}, claudeBin: path.join(dir, "does-not-exist") })!;
    const msg = await reg.complete(claudeCodeModel({}), ctx("q") as never);
    expect(msg.stopReason).toBe("error");
    expect(msg.errorMessage).toMatch(/ENOENT|not found/i);
  });
});
