// RF-WASM-10 — Phase 3, module #5: capture the GOLDEN VECTOR CORPUS for the
// CONTEXT registry core.
//
// The corpus is captured from the TypeScript SPECIFICATION
// (`src/repl/context-store.ts` + `src/repl/context.ts`), which stays the
// executable oracle AND the fallback (RF-WASM-06). Two consumers replay it:
//   * the Rust crate (`cargo test`) — proves the port reproduces the corpus;
//   * the TypeScript battery (`tests/unit/wasm-core-context.test.ts`) — proves
//     the SHIPPED binary reproduces the corpus.
//
// A divergence is a specification disagreement and is resolved against
// `tests/REQUIREMENTS.md` — never by editing an existing test (Restriction 15).
//
// Usage: bun run scripts/gen-wasm-context-golden.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { findContextByTopic, suggestMnemonicKey } from "../src/repl/context-store.js";
import { parseContextReadOutput } from "../src/repl/context.js";
import { setSyncCoreEnabled } from "../src/wasm/sync-ops.js";

// The corpus captures the TypeScript SPECIFICATION, so the WASM delegation is
// disabled explicitly — the corpus must never capture the implementation it is
// supposed to validate.
setSyncCoreEnabled(false);

const ROOT = resolve(import.meta.dirname, "..");
const OUT_DIR = resolve(ROOT, "tests", "fixtures", "wasm-core");
const OUT_FILE = resolve(OUT_DIR, "context-corpus.json");

type ContextOp =
  | "CONTEXT_SUGGEST_KEY"
  | "CONTEXT_FIND_BY_TOPIC"
  | "CONTEXT_PARSE_READ_OUTPUT";

interface GoldenCase {
  id: string;
  op: ContextOp;
  input: unknown;
  expected: unknown;
}

const cases: GoldenCase[] = [];

function add(entry: GoldenCase): void {
  cases.push(entry);
}

// ---------------------------------------------------------------------------
// CONTEXT_SUGGEST_KEY — context-store.ts::suggestMnemonicKey
// ---------------------------------------------------------------------------
const KEY_CASES: Array<{ intent: string; prefix?: string; rf?: string }> = [
  { intent: "analysis of polyrepl scope and architecture" },
  { intent: "fix pyrepl preview header colorization", prefix: "fix", rf: "RF-171" },
  { intent: "2024 annual planning report review" },
  { intent: "the and of it" },
  { intent: "tmp" },
  { intent: "" },
  { intent: "WASM core port conformance corpus" },
  { intent: "agent state context registry registration" },
  { intent: "a" },
  { intent: "implement the golden vector replay in the rust crate" },
  { intent: "cafe du marche analyse" },
  { intent: "x", prefix: "RF-207" },
  { intent: "session snapshot memento restore" },
  { intent: "1234" },
  { intent: "polyrepl", prefix: "ctx", rf: "RF-208" },
];

for (const c of KEY_CASES) {
  add({
    id: `context-suggest-key/${JSON.stringify(c.intent)}/${c.prefix ?? ""}/${c.rf ?? ""}`,
    op: "CONTEXT_SUGGEST_KEY",
    input: { intent: c.intent, prefix: c.prefix, rf: c.rf },
    expected: { key: suggestMnemonicKey(c.intent, c.prefix, c.rf) },
  });
}

// ---------------------------------------------------------------------------
// CONTEXT_FIND_BY_TOPIC — context-store.ts::findContextByTopic
// ---------------------------------------------------------------------------
interface CompactEntry {
  kind: string;
  captured_at: string;
  body_hash: string;
  preview: string;
  preview_tail: string;
  body_length: number;
  intent: string;
  meta?: Record<string, unknown>;
}

function entry(intent: string, extra?: Partial<CompactEntry>): CompactEntry {
  return {
    kind: "action",
    captured_at: "2026-11-07T09:30:00.000Z",
    body_hash: "0123456789abcdef0123456789abcdef",
    preview: intent.slice(0, 40),
    preview_tail: "",
    body_length: intent.length,
    intent,
    ...(extra ?? {}),
  };
}

type EntryPair = [string, unknown];

const TOPIC_CASES: Array<{
  id: string;
  entries: EntryPair[];
  topic: string;
  options?: { minOverlap?: number; rfTag?: string };
}> = [
  {
    id: "context-find-by-topic/single-match",
    entries: [
      ["wasm_core_port", entry("port the wasm core conformance corpus")],
      ["pyrepl_preview", entry("fix the pyrepl preview header colorization")],
    ],
    topic: "fix pyrepl preview header colorization",
  },
  {
    id: "context-find-by-topic/no-match",
    entries: [["wasm_core_port", entry("port the wasm core conformance corpus")]],
    topic: "baking sourdough bread at home",
  },
  {
    id: "context-find-by-topic/empty-state",
    entries: [],
    topic: "anything at all",
  },
  {
    id: "context-find-by-topic/rf-tag-selects",
    entries: [
      ["alpha_entry", entry("shared topic words here", { meta: { rf: "RF-1" } })],
      ["beta_entry", entry("shared topic words here", { meta: { rf: "RF-2" } })],
    ],
    topic: "shared topic words here",
    options: { rfTag: "RF-2" },
  },
  {
    id: "context-find-by-topic/rf-tag-without-match",
    entries: [["alpha_entry", entry("shared topic words here", { meta: { rf: "RF-1" } })]],
    topic: "shared topic words here",
    options: { rfTag: "RF-9" },
  },
  {
    id: "context-find-by-topic/rf-tag-without-meta",
    entries: [["alpha_entry", entry("shared topic words here")]],
    topic: "shared topic words here",
    options: { rfTag: "RF-1" },
  },
  {
    id: "context-find-by-topic/skips-non-context-values",
    entries: [
      ["not_a_context", "a plain string"],
      ["incomplete", { kind: "action", intent: "incomplete entry without the rest" }],
      ["real_entry", entry("the only real context entry")],
    ],
    topic: "the only real context entry",
  },
  {
    id: "context-find-by-topic/tie-keeps-the-first",
    entries: [
      ["first_twin", entry("identical intent for both twins")],
      ["second_twin", entry("identical intent for both twins")],
    ],
    topic: "identical intent for both twins",
  },
  {
    id: "context-find-by-topic/strict-threshold",
    entries: [["alpha_entry", entry("alpha beta gamma delta")]],
    topic: "alpha beta gamma delta epsilon",
    options: { minOverlap: 0.99 },
  },
  {
    id: "context-find-by-topic/loose-threshold",
    entries: [["alpha_entry", entry("alpha beta gamma delta")]],
    topic: "alpha beta gamma delta epsilon",
    options: { minOverlap: 0.1 },
  },
];

for (const c of TOPIC_CASES) {
  const state = Object.fromEntries(c.entries) as Record<string, unknown>;
  add({
    id: c.id,
    op: "CONTEXT_FIND_BY_TOPIC",
    input: { entries: c.entries, topic: c.topic, ...(c.options ?? {}) },
    expected: findContextByTopic(state, c.topic, c.options),
  });
}

// ---------------------------------------------------------------------------
// CONTEXT_PARSE_READ_OUTPUT — context.ts::parseContextReadOutput
// ---------------------------------------------------------------------------
const b64 = (s: string): string => Buffer.from(s, "utf8").toString("base64");

const READ_CASES: string[] = [
  `${b64("general context text")}\n3`,
  "",
  "   \n  ",
  `${b64("")}\n1`,
  b64("general context text"),
  `${b64("general context text")}\nnot-a-number`,
  `${b64("general context text")}\n7abc`,
  `${b64("general context text")}\n-2`,
  `  ${b64("general context text")}\n4  \n`,
  `${b64("general context text")}\n0`,
  `${b64("line one")}\n5\nextra line`,
  `${b64("contexto geral com acentos e emoji")}\n2`,
];

for (const output of READ_CASES) {
  add({
    id: `context-parse-read-output/${JSON.stringify(output)}`,
    op: "CONTEXT_PARSE_READ_OUTPUT",
    input: { output },
    expected: { context: parseContextReadOutput(output) },
  });
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(
  OUT_FILE,
  `${JSON.stringify(
    {
      version: 1,
      note: "Golden vectors for the CONTEXT registry core (RF-WASM-10). Captured from the TypeScript specification (src/repl/context-store.ts + src/repl/context.ts) — never from the Rust port.",
      cases,
    },
    null,
    2,
  )}\n`,
);

process.stdout.write(`context-corpus.json written (${cases.length} cases)\n`);
