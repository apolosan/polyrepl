// RF-WASM-01 — Phase 3: capture the GOLDEN VECTOR CORPUS.
//
// The TypeScript implementation is the executable SPECIFICATION of the pure
// core. This script captures its behavior as a corpus of (input, expected
// output) pairs, committed under `tests/fixtures/wasm-core/`.
//
// Two consumers replay the corpus:
//   * the Rust crate (`cargo test`) — proves the port reproduces the corpus
//     byte-for-byte;
//   * the TypeScript battery (`tests/unit/wasm-core-conformance.test.ts`) —
//     proves the SHIPPED binary reproduces the corpus.
//
// A divergence is a specification disagreement and must be resolved against
// `tests/REQUIREMENTS.md` — never by editing an existing test (Restriction 15).
//
// Usage: bun run gen:wasm-golden
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseSentinelLine, stripReplNoise } from "../src/repl/protocol.js";
import { buildEnvelope } from "../src/repl/envelope.js";
import { buildReflectionFallback, buildSituationFallback, } from "../src/repl/narrative-fallback.js";
import { byTokens } from "../src/rlm/chunking.js";
import { setLiveLocaleForTests } from "../src/i18n/index.js";
import { setSyncCoreEnabled } from "../src/wasm/sync-ops.js";
// The truncation corpus is captured from the PI HOST implementation (the
// authority for the 50KB/2000-line output cap), so the TypeScript port and
// the Rust core are both measured against it.
import { truncateHead as hostTruncateHead } from "@earendil-works/pi-coding-agent";
// The corpus captures the TypeScript SPECIFICATION, so the WASM delegation is
// disabled explicitly — the corpus must never capture the implementation it is
// supposed to validate.
setSyncCoreEnabled(false);
const ROOT = resolve(import.meta.dirname, "..");
const OUT_DIR = resolve(ROOT, "tests", "fixtures", "wasm-core");
const cases = [];
function add(entry) {
    cases.push(entry);
}
// ---------------------------------------------------------------------------
// PARSE_SENTINEL — protocol.ts::parseSentinelLine
// ---------------------------------------------------------------------------
const SENTINEL_LINES = [
    "<<LUAREPL:deadbeef:OK>>",
    "<<LUAREPL:deadbeef:OK:6869>>",
    "<<LUAREPL:deadbeef:ERR:626f6f6d>>",
    "<<LUAREPL:deadbeef:REQ:61>>",
    "<<LUAREPL:0123456789abcdef:OK>>",
    "<<PYREPL:deadbeef:OK>>",
    "<<JSREPL:deadbeef:OK:7b2261223a31327d>>",
    "<<LUAREPL:deadbeef:OK>>\r",
    "not a sentinel",
    "<<LUAREPL:ZZ:OK>>",
    "<<LUAREPL:deadbeef:MAYBE>>",
    "<<OTHER:deadbeef:OK>>",
    "<<LUAREPL:deadbeef:OK:zz>>",
];
for (const line of SENTINEL_LINES) {
    add({
        id: `parse-sentinel/${JSON.stringify(line)}`,
        op: "PARSE_SENTINEL",
        input: { line, prefix: "LUAREPL" },
        expected: parseSentinelLine(line, "LUAREPL"),
    });
}
// ---------------------------------------------------------------------------
// STRIP_NOISE — protocol.ts::stripReplNoise
// ---------------------------------------------------------------------------
const NOISE_CASES = [
    {
        raw: "Lua 5.5.1  Copyright (C) 1994-2023 Lua.org, Inc.\n> print(1)\n1\n> ",
        firstRead: true,
        sentLine: "print(1)",
    },
    {
        raw: "> > > ",
        firstRead: false,
    },
    {
        raw: "output line\n<<LUAREPL:deadbeef:OK>>\nmore output",
        firstRead: false,
    },
    {
        raw: "keep this << not a frame\n<<PYREPL:deadbeef:ERR:626f6f6d>>\nkeep that",
        firstRead: false,
    },
    {
        raw: "<<LUAREPL:deadbeef:OK>>",
        firstRead: false,
    },
    {
        raw: "no noise here",
        firstRead: false,
    },
    {
        raw: "banner only\nLua 5.4.6  Copyright (C) 1994-2023 Lua.org, Inc.\n",
        firstRead: true,
    },
    {
        raw: "carriage\r\nreturns\r\n",
        firstRead: false,
    },
    {
        raw: "trailing\n_RET>>ab12",
        firstRead: false,
    },
    {
        raw: "> print('x')\nvalue\n> ",
        firstRead: false,
        sentLine: "print('x')",
    },
];
for (const c of NOISE_CASES) {
    add({
        id: `strip-noise/${c.raw.slice(0, 24)}`,
        op: "STRIP_NOISE",
        input: { raw: c.raw, firstRead: c.firstRead, sentLine: c.sentLine },
        expected: stripReplNoise(c.raw, { firstRead: c.firstRead, sentLine: c.sentLine }),
    });
}
// ---------------------------------------------------------------------------
// CHUNK_BY_TOKENS — chunking.ts::byTokens
// ---------------------------------------------------------------------------
const CHUNK_CASES = [
    { text: "", nTokens: 2000 },
    { text: "a", nTokens: 2000 },
    { text: "abcdefgh", nTokens: 1 },
    { text: "abcdefghi", nTokens: 1 },
    { text: "the quick brown fox jumps over the lazy dog", nTokens: 2 },
    { text: "acentuação ação ✅ 😀", nTokens: 1 },
    { text: "x".repeat(5000), nTokens: 2000 },
];
for (const c of CHUNK_CASES) {
    add({
        id: `chunk-by-tokens/${c.nTokens}/${c.text.length}`,
        op: "CHUNK_BY_TOKENS",
        input: { text: c.text, nTokens: c.nTokens },
        expected: byTokens(c.nTokens)(c.text),
    });
}
// ---------------------------------------------------------------------------
// BUILD_ENVELOPE — envelope.ts::buildEnvelope
// ---------------------------------------------------------------------------
const ENVELOPE_CASES = [
    {
        id: "build-envelope/lua",
        locale: "en-us",
        input: {
            env: { lua: "5.5.1", rep: "/tmp/lua", polyrepl: "0.26.0" },
            stateKeys: ["alpha", "beta"],
            agentVersion: 7,
            input: "print(1)",
            output: "1",
        },
    },
    {
        id: "build-envelope/python",
        locale: "en-us",
        input: {
            env: {
                lang: "python",
                py: "3.14.0",
                ipykernel: "6.30",
                jc: "8.1",
                zmq: "27.0",
                rep: "/tmp/py",
                polyrepl: "0.26.0",
            },
            stateKeys: ["x"],
            agentVersion: 1,
            input: "x = 1",
            output: "",
        },
    },
    {
        id: "build-envelope/shell",
        locale: "en-us",
        input: {
            env: { lang: "shell", bash: "5.2", rep: "/tmp/sh", polyrepl: "0.26.0" },
            stateKeys: [],
            agentVersion: 2,
            input: "echo hi",
            output: "hi",
        },
    },
    {
        id: "build-envelope/js",
        locale: "en-us",
        input: {
            env: { lang: "js", node: "22.23.4", rep: "/tmp/js", polyrepl: "0.26.0" },
            stateKeys: [],
            agentVersion: 3,
            input: "1+1",
            output: "2",
        },
    },
    {
        id: "build-envelope/julia",
        locale: "en-us",
        input: {
            env: { lang: "julia", node: "1.10.0", rep: "/tmp/jl", polyrepl: "0.26.0" },
            stateKeys: [],
            agentVersion: 4,
            input: "1+1",
            output: "2",
        },
    },
    {
        id: "build-envelope/lisp",
        locale: "en-us",
        input: {
            env: { lang: "lisp", node: "2.4.1", rep: "/tmp/lisp", polyrepl: "0.26.0" },
            stateKeys: [],
            agentVersion: 5,
            input: "(+ 1 1)",
            output: "2",
        },
    },
    {
        id: "build-envelope/all-sections",
        locale: "en-us",
        input: {
            env: { lua: "5.5.1", rep: "/tmp/lua", polyrepl: "0.26.0" },
            stateKeys: ["a", "b", "c"],
            agentVersion: 9,
            input: "print(1)",
            output: "1",
            mcp: "mcp surface",
            helpers: "helper catalog",
            situation: "a situation",
            learning: "a learning card",
            recommendedActions: "recommended actions",
            reflection: "a reflection",
            context: "a context",
        },
    },
    {
        id: "build-envelope/many-keys",
        locale: "en-us",
        input: {
            env: { lua: "5.5.1", rep: "/tmp/lua", polyrepl: "0.26.0" },
            stateKeys: Array.from({ length: 60 }, (_v, i) => `k${i}`),
            agentVersion: 1,
            input: "x",
            output: "y",
        },
    },
    {
        id: "build-envelope/libs-segment",
        locale: "en-us",
        input: {
            env: { lua: "5.5.1", rep: "/tmp/lua", polyrepl: "0.26.0", libs: "json,lpeg" },
            stateKeys: [],
            agentVersion: 1,
            input: "x",
            output: "y",
        },
    },
    {
        id: "build-envelope/libs-segment-dropped",
        locale: "en-us",
        input: {
            env: {
                lua: "5.5.1",
                rep: "/tmp/lua",
                polyrepl: "0.26.0",
                libs: "x".repeat(300),
            },
            stateKeys: [],
            agentVersion: 1,
            input: "x",
            output: "y",
        },
    },
    {
        id: "build-envelope/pt-br",
        locale: "pt-br",
        input: {
            env: { lua: "5.5.1", rep: "/tmp/lua", polyrepl: "0.26.0" },
            stateKeys: ["a"],
            agentVersion: 1,
            input: "x",
            output: "y",
            reflection: "uma reflexão",
        },
    },
];
for (const c of ENVELOPE_CASES) {
    setLiveLocaleForTests(c.locale);
    const expected = buildEnvelope(c.input);
    setLiveLocaleForTests("en-us");
    add({
        id: c.id,
        op: "BUILD_ENVELOPE",
        input: { ...c.input, locale: c.locale },
        expected,
    });
}
// ---------------------------------------------------------------------------
// NARRATIVE_FALLBACK — narrative-fallback.ts::buildReflectionFallback /
// buildSituationFallback. The golden vectors are the SHARED CONTRACT between
// the two hand-written copies of the strings (TS spec + Rust port): no third
// copy may be added. Fractional vectors pin RF-NARR-RES-06 truncation parity
// (Math.trunc) — an integer-only vector cannot fail on that defect.
// ---------------------------------------------------------------------------
const NARRATIVE_REFLECTION_CASES = [
    {
        id: "narrative-fallback/reflection",
        fields: {
            reason: "PROVIDER_ERROR: 429",
            status: "error",
            durationMs: 1234,
            bytes: 42,
            outputBytes: 7,
            stateDiff: "added=[alpha] removed=[]",
            actionLine: "action: js script → error · 7B (1234ms)",
            language: "js",
        },
    },
    {
        id: "narrative-fallback/reflection-fractional",
        fields: {
            reason: "PROVIDER_ERROR: 429",
            status: "error",
            durationMs: 1234.9,
            bytes: 42.5,
            outputBytes: 7.9,
            stateDiff: "added=[alpha] removed=[]",
            actionLine: "action: js script → error · 7B (1234ms)",
            language: "js",
        },
    },
    {
        id: "narrative-fallback/reflection-capped",
        fields: {
            reason: "x".repeat(1500),
            status: "ok",
            durationMs: 1,
            bytes: 2,
            outputBytes: 3,
            stateDiff: "none",
            actionLine: "action: lua script → ok · 3B (1ms)",
            language: "lua",
        },
    },
];
const NARRATIVE_SITUATION_CASES = [
    {
        id: "narrative-fallback/situation",
        fields: {
            reason: "situation unavailable - no sub-LLM",
            envBody: "runtime facts: node 22, linux",
            contextGeneral: "the agent fixed the budget",
            language: "lua",
            turn: 3,
        },
    },
    {
        id: "narrative-fallback/situation-fractional-turn",
        fields: {
            reason: "situation unavailable - quota",
            envBody: "runtime facts: node 22, linux",
            contextGeneral: "",
            language: "python",
            turn: 3.9,
        },
    },
    {
        id: "narrative-fallback/situation-minimal",
        fields: {
            reason: "situation unavailable - empty answer",
            envBody: "",
            language: "js",
        },
    },
    {
        id: "narrative-fallback/situation-bom-trim",
        fields: {
            // RF-NARR-RES-06 parity edge (round-2 review P2): JS `String.prototype`
            // `.trim()` strips U+FEFF (ZWNBSP/BOM) in addition to White_Space; Rust
            // `str::trim()` does NOT. The vector pins both trimmed fields carrying
            // BOM padding: the TypeScript spec strips it, so the corpus case must
            // FAIL on the Rust port until the trim helper matches the spec.
            reason: "situation unavailable - BOM",
            envBody: "\uFEFF\u00A0 runtime facts: node 22, linux \uFEFF",
            contextGeneral: "\uFEFFthe agent fixed the budget \t",
            language: "js",
            turn: 1,
        },
    },
];
for (const c of NARRATIVE_REFLECTION_CASES) {
    add({
        id: c.id,
        op: "NARRATIVE_FALLBACK",
        input: { kind: "reflection", ...c.fields },
        expected: buildReflectionFallback(c.fields),
    });
}
for (const c of NARRATIVE_SITUATION_CASES) {
    add({
        id: c.id,
        op: "NARRATIVE_FALLBACK",
        input: { kind: "situation", ...c.fields },
        expected: buildSituationFallback(c.fields),
    });
}
// ---------------------------------------------------------------------------
// TRUNCATE_HEAD — pi's own `truncateHead` (the output cap authority)
// ---------------------------------------------------------------------------
const TRUNCATE_CASES = [
    { content: "" },
    { content: "hello" },
    { content: "a\nb\n" },
    { content: Array.from({ length: 10 }, (_v, i) => `line ${i}`).join("\n") },
    { content: Array.from({ length: 50 }, (_v, i) => `line ${i}`).join("\n"), maxLines: 10 },
    { content: Array.from({ length: 10 }, (_v, i) => `line ${i}`).join("\n"), maxLines: 10 },
    { content: Array.from({ length: 100 }, (_v, i) => `line ${i}`).join("\n"), maxBytes: 50 },
    { content: "0123456789", maxBytes: 10 },
    { content: "x".repeat(200), maxBytes: 10 },
    { content: "acentuação ✅ 😀\n".repeat(20), maxBytes: 60 },
    { content: "\n\n\n", maxLines: 2 },
    { content: `${"a".repeat(50)}\n${"b".repeat(50)}`, maxBytes: 60 },
    { content: "a\nb\nc", maxLines: 0 },
    { content: "abc", maxBytes: 0 },
    { content: "a\nb\nc\n", maxLines: 2 },
];
for (const c of TRUNCATE_CASES) {
    const options = { maxLines: c.maxLines, maxBytes: c.maxBytes };
    add({
        id: `truncate-head/${c.content.length}/${c.maxLines ?? "-"}/${c.maxBytes ?? "-"}`,
        op: "TRUNCATE_HEAD",
        input: { content: c.content, maxLines: c.maxLines, maxBytes: c.maxBytes },
        expected: hostTruncateHead(c.content, options),
    });
}
// ---------------------------------------------------------------------------
// Emit
// ---------------------------------------------------------------------------
const payload = {
    version: 1,
    note: "Golden vector corpus for the WASM core. Generated by scripts/gen-wasm-golden.ts " +
        "from the TypeScript implementation (the executable specification). Replayed by " +
        "the Rust crate and by tests/unit/wasm-core-conformance.test.ts.",
    cases,
};
mkdirSync(OUT_DIR, { recursive: true });
const file = resolve(OUT_DIR, "corpus.json");
writeFileSync(file, JSON.stringify(payload, null, 2) + "\n", "utf8");
process.stdout.write(`wrote ${file} (${cases.length} cases)\n`);
