// tests/integration/mcp-parity-julia-lisp.test.ts
//
// RF-NMCP-027: the documented `mcp` namespace (call/servers/tools) is available in the
// Julia and Common Lisp backends with the SAME semantics as Lua/Python/JS: one shared
// RF-NMCP-020 slot, free discovery, and structured args serialized to JSON. The legacy
// free functions (mcp_call / mcp-call) stay valid and share the slot with the namespace.
//
// Real interpreters, real fake MCP server (stdio), real consolidated tool. No mocks of
// the layer under test.
//
// @slow: real Julia/SBCL sessions + a spawned MCP server per test.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { polyreplTool, rememberLanguage, resetLiveLanguageForTests, type PolyreplLanguage } from "../../src/tools/polyrepl.js";
import { useReplScriptMode } from "../helpers/repl-script-mode.js";
import { resetJuliaSessionsForTests } from "../../src/repl/julia-session.js";
import { resetSbclSessionsForTests } from "../../src/repl/sbcl-session.js";
import { rearmMcpSection, resetMcpManagersForTests, shutdownMcpManagers } from "../../src/mcp/runtime.js";
import { resetMcpSectionForTests } from "../../src/mcp/catalog.js";
import { resetMcpTurnForTests } from "../../src/mcp/turn-budget.js";
import { resetHelpersGateForTests } from "../../src/repl/helpers-gate.js";

const FAKE_SERVER = `
import * as fs from "node:fs";
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\\n");
    if (m.method === "initialize") reply({ protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "fake", version: "0.0.1" } });
    else if (m.method === "tools/list") reply({ tools: [{ name: "echo", description: "echoes", inputSchema: { type: "object" } }] });
    else if (m.method === "tools/call") {
      fs.appendFileSync(process.env.COUNT_FILE, JSON.stringify(m.params.arguments ?? {}) + "\\n");
      reply({ content: [{ type: "text", text: "echo:" + JSON.stringify(m.params.arguments) }] });
    }
  }
});
`;

const SLOW = 180_000;

let root = "";
let countFile = "";
let homeBackup: string | undefined;
let depotBackup: string | undefined;

/** Arguments the fake server actually received, one JSON object per execution. */
function executedArgs(): Array<Record<string, unknown>> {
  if (!fs.existsSync(countFile)) return [];
  return fs
    .readFileSync(countFile, "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

/** Run one turn and return ONLY the [OUTPUT] body: the [INPUT] echo must never satisfy an assertion. */
async function run(language: PolyreplLanguage, code: string): Promise<string> {
  rememberLanguage(language, root);
  const result = await polyreplTool.execute("mcp-parity", { code, timeout_ms: 60_000 }, undefined, undefined, {
    cwd: root,
  } as never);
  const envelope = result.content.find((c) => c.type === "text")?.text ?? "";
  const match = /## \[OUTPUT\]\n```text\n([\s\S]*?)\n```/.exec(envelope);
  return match?.[1] ?? `<no [OUTPUT] section>\n${envelope}`;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-parity-"));
  useReplScriptMode(root);
  homeBackup = process.env.HOME;
  depotBackup = process.env.JULIA_DEPOT_PATH;
  process.env.HOME = root; // isolate user-level MCP configs
  if (homeBackup) process.env.JULIA_DEPOT_PATH = depotBackup ?? path.join(homeBackup, ".julia");
  const server = path.join(root, "fake-server.mjs");
  fs.writeFileSync(server, FAKE_SERVER);
  countFile = path.join(root, "executions.log");
  fs.mkdirSync(path.join(root, ".pi"), { recursive: true });
  fs.writeFileSync(
    path.join(root, ".pi", "mcp.json"),
    JSON.stringify({
      mcpServers: {
        fake: { command: process.execPath, args: [server], env: { COUNT_FILE: countFile }, directTools: true },
      },
    }),
  );
  resetMcpManagersForTests();
  resetMcpTurnForTests();
  resetMcpSectionForTests();
  rearmMcpSection();
  resetHelpersGateForTests();
  resetJuliaSessionsForTests();
  resetSbclSessionsForTests();
  resetLiveLanguageForTests();
});

afterEach(async () => {
  resetJuliaSessionsForTests();
  resetSbclSessionsForTests();
  await shutdownMcpManagers();
  resetMcpManagersForTests();
  resetMcpTurnForTests();
  resetLiveLanguageForTests();
  if (homeBackup !== undefined) process.env.HOME = homeBackup;
  if (depotBackup !== undefined) process.env.JULIA_DEPOT_PATH = depotBackup;
  else delete process.env.JULIA_DEPOT_PATH;
  fs.rmSync(root, { recursive: true, force: true });
});

describe("RF-NMCP-027a: Julia — mcp namespace", () => {
  it(
    "RF-NMCP-027a: mcp.call executes the tool once with the JSON-string args forwarded verbatim",
    async () => {
      const text = await run("julia", '"got=" * mcp.call("fake", "echo", "{\\"n\\":7}")');
      expect(text).not.toMatch(/UndefVarError/);
      expect(text).toContain('got={"ok":true');
      expect(text).toContain('echo:{\\"n\\":7}');
      expect(executedArgs()).toEqual([{ n: 7 }]);
    },
    SLOW,
  );

  it(
    "RF-NMCP-027b: mcp.servers()/mcp.tools() return the configured catalog and leave the slot free",
    async () => {
      const text = await run(
        "julia",
        [
          's = mcp.servers()',
          't = mcp.tools("fake")',
          'c = mcp.call("fake", "echo", "{\\"k\\":1}")',
          '"servers_has_fake=$(occursin("fake", s)) tools_has_echo=$(occursin("echo", t))|call=" * c',
        ].join("\n"),
      );
      expect(text).toContain("servers_has_fake=true tools_has_echo=true");
      expect(text).not.toContain("turn_budget_exhausted");
      expect(executedArgs()).toEqual([{ k: 1 }]);
    },
    SLOW,
  );

  it(
    "RF-NMCP-027c: legacy mcp_call and mcp.call share ONE slot — the second is refused, the script continues",
    async () => {
      const text = await run(
        "julia",
        [
          'a = mcp_call("fake", "echo", "{\\"n\\":1}")',
          'b = mcp.call("fake", "echo", "{\\"n\\":2}")',
          'after = "after-second"',
          '"first=" * a * "|second=" * b * "|" * after',
        ].join("\n"),
      );
      expect(text).toContain("first=");
      expect(text).toContain("turn_budget_exhausted");
      expect(text).toContain("after-second");
      expect(executedArgs()).toEqual([{ n: 1 }]);
    },
    SLOW,
  );

  it(
    "RF-NMCP-027d: structured args (Dict / NamedTuple) are serialized to JSON, not stringified",
    async () => {
      await run("julia", 'mcp.call("fake", "echo", Dict("n" => 3, "s" => "a\\nb"))');
      expect(executedArgs()).toEqual([{ n: 3, s: "a\nb" }]);

      await run("julia", 'mcp.call("fake", "echo", (q = 4,))');
      expect(executedArgs()).toEqual([{ n: 3, s: "a\nb" }, { q: 4 }]);
    },
    SLOW,
  );
});

describe("RF-NMCP-027e: Common Lisp — mcp package", () => {
  it(
    "RF-NMCP-027e: (mcp:call ...) executes the tool once with the JSON-string args forwarded",
    async () => {
      const text = await run("lisp", '(format t "got=~A~%" (mcp:call "fake" "echo" "{\\"n\\":7}"))');
      expect(text).not.toMatch(/package .*MCP.* does not exist|PACKAGE-DOES-NOT-EXIST/i);
      expect(text).toContain('got={"ok":true');
      expect(text).toContain('echo:{\\"n\\":7}');
      expect(executedArgs()).toEqual([{ n: 7 }]);
    },
    SLOW,
  );

  it(
    "RF-NMCP-027f: (mcp:servers)/(mcp:tools) return the configured catalog and leave the slot free",
    async () => {
      const text = await run(
        "lisp",
        [
          '(format t "servers_has_fake=~A tools_has_echo=~A~%"',
          '  (if (search "fake" (mcp:servers)) "yes" "no")',
          '  (if (search "echo" (mcp:tools "fake")) "yes" "no"))',
          '(format t "call=~A~%" (mcp:call "fake" "echo" "{\\"k\\":1}"))',
        ].join("\n"),
      );
      expect(text).toContain("servers_has_fake=yes tools_has_echo=yes");
      expect(text).not.toContain("turn_budget_exhausted");
      expect(executedArgs()).toEqual([{ k: 1 }]);
    },
    SLOW,
  );

  it(
    "RF-NMCP-027g: legacy mcp-call and mcp:call share ONE slot — the second is refused, the script continues",
    async () => {
      const text = await run(
        "lisp",
        [
          '(format t "first=~A~%" (mcp-call "fake" "echo" "{\\"n\\":1}"))',
          '(format t "second=~A~%" (mcp:call "fake" "echo" "{\\"n\\":2}"))',
          '(format t "after-second~%")',
        ].join("\n"),
      );
      expect(text).toContain("first=");
      expect(text).toContain("turn_budget_exhausted");
      expect(text).toContain("after-second");
      expect(executedArgs()).toEqual([{ n: 1 }]);
    },
    SLOW,
  );

  it(
    "RF-NMCP-027h: a hash-table args object is JSON-encoded (call omitted args defaults to {})",
    async () => {
      await run(
        "lisp",
        [
          '(let ((h (make-hash-table :test (quote equal))))',
          '  (setf (gethash "n" h) 3 (gethash "s" h) "x")',
          '  (format t "~A~%" (mcp:call "fake" "echo" h)))',
        ].join("\n"),
      );
      expect(executedArgs()).toEqual([{ n: 3, s: "x" }]);

      await run("lisp", '(format t "~A~%" (mcp:call "fake" "echo"))');
      expect(executedArgs()).toEqual([{ n: 3, s: "x" }, {}]);
    },
    SLOW,
  );
});
