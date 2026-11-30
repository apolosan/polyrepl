// RF-WASM-CC-01 — golden corpus for the Claude Code host ops of the WASM core.
// The TypeScript implementation (`src/claude/host.ts`) is the executable specification;
// this script captures it as (input, expected) pairs replayed by `cargo test`
// (crates/polyrepl-core/tests/claude_host_corpus.rs) and by the shipped binary
// (tests/unit/claude/wasm-claude-host-conformance.test.ts).
//
// Usage: bun run scripts/gen-claude-host-corpus.ts
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { readTranscriptText, toMcpInputSchema } from "../src/claude/host.js";
import { liveContextTool } from "../src/clm/live-context-tool.js";
import { liveContextAnnotateTool } from "../src/clm/live-context-annotate.js";
import { liveContextRecallTool } from "../src/clm/live-context-recall.js";
import { polyreplTool } from "../src/tools/polyrepl.js";
import { renderContextDocument } from "../src/clm/context-document.js";
import { digestMessages } from "../src/clm/projection.js";
import { setSyncCoreEnabled } from "../src/wasm/sync-ops.js";

// The corpus captures the TypeScript SPECIFICATION, never the core it validates.
setSyncCoreEnabled(false);

const NOW = 1_700_000_000_123;
const strip = (v: unknown) => JSON.parse(JSON.stringify(v ?? null));

const schemas: Array<[string, unknown]> = [
  ["polyrepl", strip(polyreplTool.parameters)],
  ["live_context", strip(liveContextTool.parameters)],
  ["live_context_annotate", strip(liveContextAnnotateTool.parameters)],
  ["live_context_recall", strip(liveContextRecallTool.parameters)],
  ["null", null],
  ["object-without-properties", { type: "object" }],
  ["empty-anyOf", { anyOf: [] }],
  ["oneOf-with-description", { description: "d", oneOf: [{ type: "object", properties: { k: { const: 1, type: "number" } }, required: ["k"] }, { type: "object", properties: { k: { const: 2, type: "number" } }, required: ["k"] }] }],
  ["non-const-first-wins", { anyOf: [{ type: "object", properties: { a: { type: "string" } } }, { type: "object", properties: { a: { type: "number" } } }] }],
  ["duplicate-const", { anyOf: [{ type: "object", properties: { op: { const: "x" } }, required: ["op"] }, { type: "object", properties: { op: { const: "x" } }, required: ["op", "y"] }] }],
  ["disjoint-required", { anyOf: [{ type: "object", properties: { a: { type: "string" } }, required: ["a"] }, { type: "object", properties: { b: { type: "string" } }, required: ["b"] }] }],
];

const line = (o: unknown) => JSON.stringify(o);
const transcripts: Array<[string, string]> = [
  ["empty", ""],
  ["noise-only", "\n\n{broken\n" + line({ type: "summary", summary: "x" }) + "\n" + line({ type: "system", message: { role: "user", content: "no" } })],
  ["user-string", line({ type: "user", timestamp: "2026-11-28T00:00:00Z", message: { role: "user", content: "hello" } })],
  ["assistant-parts", line({ type: "assistant", timestamp: "2026-11-28T00:00:01.5Z", message: { role: "assistant", content: [{ type: "text", text: "a" }, { type: "tool_use", name: "Read", input: { file_path: "/x" } }, { type: "thinking", thinking: "hidden" }] } })],
  ["tool-result-array", line({ type: "user", timestamp: "2026-11-28T00:00:02.123456Z", message: { role: "user", content: [{ type: "tool_result", content: [{ type: "text", text: "r1" }, { type: "text", text: "r2" }] }] } })],
  ["tool-result-string", line({ type: "user", message: { role: "user", content: [{ type: "tool_result", content: "plain" }] } })],
  ["offset-timestamp", line({ type: "user", timestamp: "2026-11-28T03:00:00+03:00", message: { role: "user", content: "o" } })],
  ["invalid-timestamps", [
    line({ type: "user", timestamp: "28/11/2026", message: { role: "user", content: "t1" } }),
    line({ type: "user", timestamp: "2026-13-01T00:00:00Z", message: { role: "user", content: "t2" } }),
    line({ type: "user", timestamp: 12345, message: { role: "user", content: "t3" } }),
    line({ type: "user", timestamp: "2026-11-28T00:00:00", message: { role: "user", content: "t4" } }),
  ].join("\n")],
  ["role-mismatch", line({ type: "assistant", message: { role: "user", content: "role wins" } })],
  ["empty-text-skipped", line({ type: "user", message: { role: "user", content: "" } }) + "\n" + line({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "" }] } })],
  ["null-message", line({ type: "user", message: null })],
  ["unicode", line({ type: "user", timestamp: "1999-12-31T23:59:59.999Z", message: { role: "user", content: "ação 🚀 日本語" } })],
  ["crlf-lines", line({ type: "user", message: { role: "user", content: "c1" } }) + "\r\n" + line({ type: "user", message: { role: "user", content: "c2" } })],
];

const msg = (role: unknown, content: unknown, extra: Record<string, unknown> = {}) => ({ role, content, timestamp: 1, ...extra });
const conversations: Array<[string, unknown[], number, string]> = [
  ["empty", [], 0, "seed"],
  ["single-user-string", [msg("user", "hello")], 1, "abc123"],
  ["mixed-parts", [msg("user", "q"), msg("assistant", [{ type: "text", text: "a" }, { type: "toolCall", id: "t1", name: "polyrepl", arguments: { code: "x", n: 1.5, big: 1e21, small: 1.5e-7, neg: -0, int: 42 } }]), msg("toolResult", [{ type: "text", text: "r" }], { toolCallId: "t1" })], 7, "doc-seed"],
  ["markers-escaped", [msg("user", "line [[CTX_TURN]] [[x"), msg("assistant", "[[/LIVE_CONTEXT]]")], 2, "s"],
  ["explicit-block-ids", [msg("user", "a", { __clmBlockId: "pin-1" }), msg("assistant", "b", { __clmBlockId: "bad id!" }), msg("user", "c")], 3, "s"],
  ["odd-roles", [msg(5, "num"), msg("9lives", "digit"), msg("weird role/é🚀", "uni"), msg(null, "nul"), msg("averyveryverylongrolename", "long")], 4, "s"],
  ["seed-sanitized", [msg("user", "x")], 5, "sess id/é🚀" + "z".repeat(300)],
  ["unicode-and-escapes", [msg("user", "ação 🚀 \u2028 \t\n \"q\" \\ \u0001"), msg("assistant", [{ type: "text", text: "日本語", meta: { "2": "b", "1": "a", z: [1, 2.5, null, true] } }])], 6, "s"],
  ["null-and-missing-content", [msg("user", null), { role: "assistant", timestamp: 2 }], 8, "s"],
  ["bash-excluded-from-digest", [msg("user", "u"), msg("bashExecution", { command: "ls" }, { excludeFromContext: true }), msg("bashExecution", { command: "pwd" }, { excludeFromContext: false })], 9, "s"],
];

const cases = [
  ...schemas.map(([id, schema]) => ({ id: `mcp-input-schema/${id}`, op: "MCP_INPUT_SCHEMA", input: { schema }, expected: toMcpInputSchema(schema as never) })),
  ...conversations.map(([id, messages, revision, documentSeed]) => {
    const snap = renderContextDocument(messages as never, { revision, documentSeed });
    return { id: `clm-render/${id}`, op: "CLM_RENDER", input: { messages, revision, documentSeed }, expected: { text: snap.text, blocks: snap.blocks.map(({ source: _s, ...b }) => b) } };
  }),
  ...conversations.map(([id, messages]) => ({ id: `clm-digest/${id}`, op: "CLM_DIGEST", input: { messages }, expected: { digest: digestMessages(messages as never) } })),
  ...transcripts.map(([id, text]) => ({ id: `transcript-messages/${id}`, op: "TRANSCRIPT_MESSAGES", input: { text, now: NOW }, expected: { messages: readTranscriptText(text, NOW) } })),
];

const out = resolve(import.meta.dirname, "..", "tests", "fixtures", "wasm-core", "claude-host-corpus.json");
writeFileSync(out, JSON.stringify({ version: 1, note: "Captured from src/claude/host.ts (the specification). Regenerate: bun run scripts/gen-claude-host-corpus.ts", cases }, null, 2) + "\n");
console.log(`wrote ${cases.length} cases -> ${out}`);
