// RF-06: per-turn audit envelope — markdown sections [ENV]/[STATE]/[INPUT]/[OUTPUT]/[END].
// RF-UX-NODUMP (2026-10-25, explicit user instruction): the [DUMP] section was
// retired from every REPL — snapshot bookkeeping proved nothing to the reader.
// Each section is a heading + fenced body. [INPUT] uses ```lua for syntax
// highlighting (via renderResult -> Markdown -> highlightCode); the rest use
// ```text to keep output portable and to avoid the unsound Lua long-comment
// escape that the previous implementation relied on.
import { describe, expect, it } from "vitest";
import { buildEnvelope, buildEnvelopeSections, buildCollapsedPreview, getReflectionNotice } from "../../src/repl/envelope.js";
const baseEnv = { lua: "Lua 5.5", rep: "lua5.5 -i", polyrepl: "0.1.0" };
const baseDump = { ok: true, path: "/tmp/snap.lua", bytes: 1668, keyCount: 7 };
describe("buildEnvelope (RF-06)", () => {
    it("RF-06: produces five sections in canonical order: ENV, STATE, INPUT, OUTPUT, END", () => {
        const env = buildEnvelope({
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "print('x')",
            output: "x\n",
            dump: baseDump,
        });
        const sections = buildEnvelopeSections({
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "print('x')",
            output: "x\n",
            dump: baseDump,
        });
        expect(sections.map((s) => s.label)).toEqual(["ENV", "STATE", "INPUT", "OUTPUT", "END"]);
        // every section header is present in canonical order
        const order = ["ENV", "STATE", "INPUT", "OUTPUT", "END"].map((m) => env.indexOf(`## [${m}]`));
        expect(order.every((i) => i >= 0)).toBe(true);
        for (let i = 1; i < order.length; i++)
            expect(order[i] > order[i - 1]).toBe(true);
    });
    it("RF-06: [INPUT] is wrapped in a ```lua fence (renderer triggers Lua syntax highlighting)", () => {
        const env = buildEnvelope({
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "print('x')",
            output: "x\n",
            dump: baseDump,
        });
        expect(env).toContain("## [INPUT]\n```lua\nprint('x')\n```");
    });
    it("RF-06: [OUTPUT] is wrapped in a ```text fence (portable; ignores Lua-comment escape)", () => {
        const env = buildEnvelope({
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "x = 1",
            output: "value: 1\n",
            dump: baseDump,
        });
        expect(env).toContain("## [OUTPUT]\n```text\nvalue: 1\n\n```");
        // [OUTPUT] must not be a Lua long comment any more (regression guard).
        expect(env).not.toContain("--[[");
    });
    it("RNF-15: [OUTPUT] containing `]]` does NOT need escaping (text fence is opaque)", () => {
        const env = buildEnvelope({
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "x",
            output: "line with ]] inside\nand ]] here\n",
            dump: baseDump,
        });
        // the text fence carries the bytes verbatim — no escape corruption
        expect(env).toContain("line with ]] inside");
        expect(env).toContain("and ]] here");
    });
    it("RF-06: empty [OUTPUT] omits the fenced body and keeps only the heading", () => {
        const env = buildEnvelope({
            env: baseEnv,
            stateKeys: [],
            agentVersion: 1,
            input: "x",
            output: "",
            dump: baseDump,
        });
        expect(env).toContain("## [OUTPUT]");
        // no ```text fence follows the empty [OUTPUT] heading
        expect(env).not.toMatch(/## \[OUTPUT\]\n```text/);
    });
    it("RF-06: [ENV] body interpolates lua version, rep path and tool version", () => {
        const env = buildEnvelope({
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "x",
            output: "",
            dump: baseDump,
        });
        expect(env).toContain("```text\nlua=Lua 5.5 rep=lua5.5 -i polyrepl=0.1.0\n```");
    });
    it("RF-06: [STATE] body lists keys, count and AGENT_VERSION", () => {
        const env = buildEnvelope({
            env: baseEnv,
            stateKeys: ["a", "b", "c"],
            agentVersion: 7,
            input: "x",
            output: "",
            dump: baseDump,
        });
        expect(env).toContain("```text\nAGENT_STATE keys: a, b, c (3 entries, AGENT_VERSION=7)\n```");
    });
    it("RF-UX-NODUMP: a successful dump payload renders NO [DUMP] section", () => {
        const env = buildEnvelope({
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "x",
            output: "",
            dump: baseDump,
        });
        expect(env).not.toContain("## [DUMP]");
        expect(env).not.toContain("path=/tmp/snap.lua");
    });
    it("RF-UX-NODUMP: a FAILED dump payload renders NO [DUMP] section either", () => {
        const env = buildEnvelope({
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "x",
            output: "",
            dump: { ok: false, reason: "io.open nil" },
        });
        expect(env).not.toContain("DUMP");
        expect(env).not.toContain("ERROR io.open nil");
    });
    it("RF-06 / RF-320 (amended 2026-11-19): every stored key is COUNTED, only the first 20 are displayed", () => {
        const env = buildEnvelope({
            env: baseEnv,
            stateKeys: Array.from({ length: 50 }, (_, i) => "k" + i),
            agentVersion: 1,
            input: "x",
            output: "",
            dump: baseDump,
        });
        expect(env).toMatch(/\(50 entries/);
        expect(env).toContain("k0,");
        expect(env).toContain("k19");
        expect(env).not.toContain("k20,");
        expect(env).not.toContain("k49");
    });
    it("RF-06: buildEnvelopeSections returns five typed entries with lang hints", () => {
        const sections = buildEnvelopeSections({
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "x",
            output: "y",
            dump: baseDump,
        });
        expect(sections).toHaveLength(5);
        expect(sections[2]).toMatchObject({ label: "INPUT", lang: "lua" });
        expect(sections[3]).toMatchObject({ label: "OUTPUT", lang: "text" });
        expect(sections[4]).toMatchObject({ label: "END" });
    });
});
describe("RF-59: collapsed envelope preview — whole-frame few-line summary (TUI ctrl+o)", () => {
    const baseEnv = [
        "## [ENV]", "\x60\x60\x60text", "lua=Lua 5.5 rep=lua5.5 -i polyrepl=0.4.0", "\x60\x60\x60", "",
        "## [STATE]", "\x60\x60\x60text", "AGENT_STATE keys: x (1 entries, AGENT_VERSION=1)", "\x60\x60\x60", "",
        "## [INPUT]", "\x60\x60\x60lua",
        "local function greet(name)", "  print('hello, ' .. tostring(name))", "end", "greet('world')", "\x60\x60\x60", "",
        "## [OUTPUT]", "\x60\x60\x60text", "hello, world", "\x60\x60\x60", "",
        "## [DUMP]", "\x60\x60\x60text", "path=/tmp/snap.lua bytes=512 keys=3", "\x60\x60\x60", "",
        "## [END]",
    ].join("\n");
    it("RF-59: collapsed preview is a compact whole-frame summary (<= 6 non-empty lines)", () => {
        const out = buildCollapsedPreview(baseEnv);
        const nonEmpty = out.split("\n").filter((l) => l.trim().length > 0);
        expect(nonEmpty.length).toBeLessThanOrEqual(6);
    });
    it("RF-59: summary surfaces env, state count, input/output line counts and expand hint (DUMP removed)", () => {
        const out = buildCollapsedPreview(baseEnv);
        expect(out).toContain("lua=Lua 5.5");
        expect(out).toContain("AGENT_VERSION=1");
        expect(out).toContain("INPUT: 4");
        expect(out).toContain("OUTPUT: 1");
        expect(out).not.toContain("DUMP:");
        expect(out).toContain("ctrl+o to expand");
    });
    it("RF-59: collapsed mode hides INPUT/OUTPUT content and section frames (counts only)", () => {
        const out = buildCollapsedPreview(baseEnv);
        expect(out).not.toContain("greet('world')");
        expect(out).not.toContain("hello, world");
        expect(out).not.toContain("## [INPUT]");
        expect(out).not.toContain("## [OUTPUT]");
        expect(out).not.toContain("\x60\x60\x60");
    });
    it("RF-59: wide OUTPUT is summarized by line count, never by truncated content", () => {
        const wide = ["## [OUTPUT]", "\x60\x60\x60text"];
        for (let i = 1; i <= 14; i++)
            wide.push(`line-${String(i).padStart(2, "0")}`);
        wide.push("\x60\x60\x60", "", "## [END]");
        const out = buildCollapsedPreview(wide.join("\n"));
        expect(out).toContain("OUTPUT: 14");
        expect(out).not.toContain("line-14");
    });
    it("RF-59: failed dump no longer surfaces DUMP in summary (removed)", () => {
        const failed = baseEnv.replace("path=/tmp/snap.lua bytes=512 keys=3", "ERROR io.open nil");
        const out = buildCollapsedPreview(failed);
        expect(out).not.toContain("DUMP:");
    });
    it("RF-59: returns the envelope unchanged when there are no section markers", () => {
        const plain = "just some text\nno markers here";
        expect(buildCollapsedPreview(plain)).toBe(plain);
    });
    it("RF-59: a minimal envelope still collapses to a few lines with the expand hint", () => {
        const short = ["## [ENV]", "\x60\x60\x60text", "ok", "\x60\x60\x60", "", "## [END]"].join("\n");
        const out = buildCollapsedPreview(short);
        expect(out.split("\n").filter((l) => l.trim().length > 0).length).toBeLessThanOrEqual(6);
        expect(out).toContain("ctrl+o to expand");
    });
});
describe("RF-66: one-shot [HELPERS] envelope section (knowledge from luarepl itself)", () => {
    it("RF-66: helpers catalog present -> sections order ENV, HELPERS, STATE, INPUT, OUTPUT, DUMP, END", () => {
        const sections = buildEnvelopeSections({
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "print('x')",
            output: "x\n",
            dump: baseDump,
            helpers: "fs.read_file - Read a file (head/tail)\nsh.run - run shell command",
        });
        expect(sections.map((s) => s.label)).toEqual([
            "ENV", "HELPERS", "STATE", "INPUT", "OUTPUT", "END",
        ]);
    });
    it("RF-66: HELPERS body is fenced as plain text right after ENV", () => {
        const env = buildEnvelope({
            env: baseEnv,
            stateKeys: [],
            agentVersion: 1,
            input: "print('x')",
            output: "x\n",
            dump: baseDump,
            helpers: "sh.run - run shell command",
        });
        expect(env).toContain("## [HELPERS]\n```text\nsh.run - run shell command\n```\n\n## [STATE]");
        // [ENV] body keeps its canonical shape (lua= rep= polyrepl=)
        expect(env).toContain("lua=" + baseEnv.lua + " rep=" + baseEnv.rep + " polyrepl=" + baseEnv.polyrepl);
    });
    it("RF-66: helpers omitted -> exactly five sections, no HELPERS (backward compatible)", () => {
        const sections = buildEnvelopeSections({
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "x = 1",
            output: "value: 1\n",
            dump: baseDump,
        });
        expect(sections.map((s) => s.label)).toEqual(["ENV", "STATE", "INPUT", "OUTPUT", "END"]);
    });
    it("RF-66: empty helpers string renders the section with a minimal notice, never a fence with no body", () => {
        const env = buildEnvelope({
            env: baseEnv,
            stateKeys: [],
            agentVersion: 1,
            input: "x = 1",
            output: "\n",
            dump: baseDump,
            helpers: "",
        });
        expect(env).toContain("## [HELPERS]");
    });
});
describe("RF-74: [CONTEXT] envelope section — rolling session context (sub-LLM)", () => {
    const base = {
        env: baseEnv,
        stateKeys: ["a"],
        agentVersion: 3,
        input: "print('x')",
        output: "x\n",
        reflection: "action: lua script → ok · 2B (5ms)\nanalysis:\n1. [what] note",
        dump: baseDump,
    };
    it("RF-74: context present -> section order ENV, STATE, INPUT, OUTPUT, REFLECTION, CONTEXT, END", () => {
        const sections = buildEnvelopeSections({ ...base, context: "GENERAL-CTX-901: exploring the repo" });
        expect(sections.map((s) => s.label)).toEqual([
            "ENV", "STATE", "INPUT", "OUTPUT", "REFLECTION", "CONTEXT", "END",
        ]);
    });
    it("RF-74: [CONTEXT] body is exactly the general context, fenced as plain text", () => {
        const general = "GENERAL-CTX-902: the agent is listing files before editing.";
        const env = buildEnvelope({ ...base, context: general });
        const sections = buildEnvelopeSections({ ...base, context: general });
        const sec = sections.find((s) => s.label === "CONTEXT");
        expect(sec.body).toBe(general);
        expect(sec.lang).toBe("text");
        expect(env).toContain(`## [CONTEXT]\n\x60\x60\x60text\n${general}\n\x60\x60\x60`);
    });
    it("RF-74: context omitted when undefined (backward compatible)", () => {
        const sections = buildEnvelopeSections(base);
        expect(sections.map((s) => s.label)).toEqual([
            "ENV", "STATE", "INPUT", "OUTPUT", "REFLECTION", "END",
        ]);
    });
    it("RF-74: collapsed preview surfaces the CONTEXT narrative (not a line count)", () => {
        // RF-UX-CTX: the collapsed frame is what the agent READS. It must carry the
        // [CONTEXT] narrative, not a count of its lines - the compact output alone
        // has to be enough to understand the turn.
        const env = buildEnvelope({ ...base, context: "line one\nline two" });
        const out = buildCollapsedPreview(env);
        expect(out).toContain("line one");
        expect(out).toContain("line two");
        expect(out).not.toMatch(/CONTEXT:\s*\d+\s*ln/);
    });
});
// RF-93: collapsed preview header reflects the active REPL tool
// ([LUAREPL] vs [PYREPL]). The tool name on the collapsed TUI frame must
// match the language of the session; advertising the wrong name confuses the
// operator when both REPLs are toggled in the same session.
describe("RF-93: collapsed preview header names the active REPL tool", () => {
    const sample = [
        "## [ENV]", "```text",
        "lang=python py=3.12.0 ipykernel=7.3.0 jc=8.9.1 zmq=27.2.0 rep=uv polyrepl=0.6.0",
        "```", "",
        "## [STATE]", "```text",
        "AGENT_STATE keys: counter (1 entries, AGENT_VERSION=3)",
        "```", "",
        "## [INPUT]", "```text",
        "AGENT_STATE['counter'] = AGENT_STATE.get('counter', 0) + 1",
        "print(AGENT_STATE['counter'])",
        "```", "",
        "## [OUTPUT]", "```text", "1", "```", "",
        "## [DUMP]", "```text", "path=/tmp/snap.py bytes=64 keys=1", "```", "",
        "## [END]",
    ].join("\n");
    it("RF-93: language='python' -> first line is '## [PYREPL]' (the bug fix)", () => {
        const out = buildCollapsedPreview(sample, "python");
        const lines = out.split("\n").filter((l) => l.trim().length > 0);
        expect(lines[0]).toBe("## [PYREPL]");
        // regression: must not advertise the Lua tool when previewing a Python envelope
        expect(out).not.toContain("## [LUAREPL]");
    });
    it("RF-93: language='lua' -> first line is '## [LUAREPL]' (backward compatible)", () => {
        const out = buildCollapsedPreview(sample, "lua");
        const lines = out.split("\n").filter((l) => l.trim().length > 0);
        expect(lines[0]).toBe("## [LUAREPL]");
        expect(out).not.toContain("## [PYREPL]");
    });
    it("RF-93: default language is 'lua' so existing callers (no second arg) keep their header", () => {
        const out = buildCollapsedPreview(sample);
        const lines = out.split("\n").filter((l) => l.trim().length > 0);
        expect(lines[0]).toBe("## [LUAREPL]");
    });
    it("RF-JR-91: language='julia' -> first line is '## [JULIAREPL]' (never mislabelled as LUAREPL)", () => {
        const out = buildCollapsedPreview(sample, "julia");
        const lines = out.split("\n").filter((l) => l.trim().length > 0);
        expect(lines[0]).toBe("## [JULIAREPL]");
        expect(out).not.toContain("## [LUAREPL]");
        expect(out).not.toContain("## [PYREPL]");
    });
    it("RF-LP-91: language='lisp' -> first line is '## [LISPREPL]' (never mislabelled as LUAREPL)", () => {
        const out = buildCollapsedPreview(sample, "lisp");
        const lines = out.split("\n").filter((l) => l.trim().length > 0);
        expect(lines[0]).toBe("## [LISPREPL]");
        expect(out).not.toContain("## [LUAREPL]");
        expect(out).not.toContain("## [PYREPL]");
    });
    it("RF-93: the rest of the summary (env, state, counts, expand hint) is identical regardless of language", () => {
        const lua = buildCollapsedPreview(sample, "lua");
        const py = buildCollapsedPreview(sample, "python");
        // strip the first non-empty line (the only header that differs) and compare body
        const tail = (s) => s.split("\n").filter((l) => l.trim().length > 0).slice(1).join("\n");
        expect(tail(lua)).toBe(tail(py));
        // the common body must still carry the expand hint and the env line
        expect(lua).toContain("ctrl+o to expand");
        expect(py).toContain("ctrl+o to expand");
        expect(lua).toContain("lang=python py=3.12.0");
        expect(py).toContain("lang=python py=3.12.0");
    });
});
// RF-77: hardcoded reflective-guidance notice terminates the [REFLECTION] section.
describe("buildEnvelope — REFLECTION closing notice (RF-77)", () => {
    const REFLECTION_NOTICE = "[notice] The previous questions are reflective guidance and clarifications. Answer or ignore them at your discretion, SPECIALLY when necessary to avoid regression or a real harm (e.g. a critical restriction violation, data loss, or a destructive action), and also when you are not so certain about what you are doing. Continue your task unless one of the questions surfaces a hard blocker.";
    const baseInput = {
        env: baseEnv,
        stateKeys: ["a"],
        agentVersion: 1,
        input: "print(1)",
        output: "1\n",
        dump: baseDump,
    };
    it("RF-77: REFLECTION body ends with the hardcoded notice, after the analysis content", () => {
        const sections = buildEnvelopeSections({ ...baseInput, reflection: "action: ok\nanalysis:\n1. [what] inspected envelope" });
        const refl = sections.find((s) => s.label === "REFLECTION");
        expect(refl).toBeDefined();
        expect(refl.body).toContain("1. [what] inspected envelope");
        expect(refl.body.trimEnd().endsWith(REFLECTION_NOTICE)).toBe(true);
        expect(refl.body.indexOf("[what]")).toBeLessThan(refl.body.indexOf(REFLECTION_NOTICE));
    });
    it("RF-77: notice is rendered exactly once, after [REFLECTION] header and before [END]", () => {
        const env = buildEnvelope({ ...baseInput, reflection: "action: ok" });
        expect(env.split(REFLECTION_NOTICE).length - 1).toBe(1);
        const noticePos = env.indexOf(REFLECTION_NOTICE);
        expect(noticePos).toBeGreaterThan(env.indexOf("## [REFLECTION]"));
        expect(noticePos).toBeLessThan(env.indexOf("## [END]"));
    });
    it("RF-77: no REFLECTION section -> no notice anywhere in the envelope", () => {
        const env = buildEnvelope({ ...baseInput, context: "rolling context" });
        expect(env).not.toContain("[REFLECTION]");
        expect(env).not.toContain("[notice]");
    });
});
// RF-330-b / RF-348: envelope section labels (the `## [LABEL]` headers) are
// rendered in the active UI locale. The PARSER uses canonical English
// (`section.label` stays English for parse-envelope safety), but the
// RENDERER emits the localized translation via t("env.section.LABEL") —
// so a pt-br user sees `## [AMBIENTE]` instead of `## [ENV]`. Wire-format
// stability for parsing is preserved by keeping `section.label` canonical.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach } from "vitest";
import { rememberLocale, resetLiveLocaleForTests, setLiveLocaleForTests, } from "../../src/i18n/index.js";
let tmpDir;
let originalCwd;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-env-i18n-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    // Pin the cache to en-us so we don't inherit pt-br from a stale disk
    // state at the project root (which the developer's actual session may have).
    resetLiveLocaleForTests();
    setLiveLocaleForTests("en-us");
});
afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLocaleForTests();
});
describe("RF-330-b: envelope section labels are localized at render time", () => {
    it("RF-330-b: en-us render keeps canonical English labels (regression guard)", () => {
        const env = buildEnvelope({
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "x",
            output: "y\n",
            dump: baseDump,
        });
        // Canonical English labels MUST still appear (no regression).
        // RF-UX-NODUMP: [DUMP] is retired — it is deliberately absent.
        for (const label of ["ENV", "STATE", "INPUT", "OUTPUT", "END"]) {
            expect(env, `missing canonical [${label}]`).toContain(`## [${label}]`);
        }
        expect(env).not.toContain("## [DUMP]");
    });
    it("RF-330-b: pt-br render emits localized label headers (e.g. AMBIENTE)", () => {
        rememberLocale("pt-br");
        try {
            const env = buildEnvelope({
                env: baseEnv,
                stateKeys: ["a"],
                agentVersion: 1,
                input: "x",
                output: "y\n",
                dump: baseDump,
            });
            // pt-br translations of the six canonical sections
            expect(env).toContain("## [AMBIENTE]");
            expect(env).toContain("## [ESTADO]");
            expect(env).toContain("## [ENTRADA]");
            expect(env).toContain("## [SAÍDA]");
            expect(env).toContain("## [FIM]");
        }
        finally {
            resetLiveLocaleForTests();
        }
    });
    it("RF-330-b: parser-facing section.label stays canonical English in pt-br", () => {
        rememberLocale("pt-br");
        try {
            const sections = buildEnvelopeSections({
                env: baseEnv,
                stateKeys: ["a"],
                agentVersion: 1,
                input: "x",
                output: "y\n",
                dump: baseDump,
            });
            // The canonical labels in `section.label` MUST stay English so the parser
            // keeps working. Only the rendered `## [HEADER]` line is localized.
            expect(sections.map((s) => s.label)).toEqual([
                "ENV", "STATE", "INPUT", "OUTPUT", "END",
            ]);
        }
        finally {
            resetLiveLocaleForTests();
        }
    });
    it("RF-330-b: pt-br HELPERS section emits AJUDANTES header", () => {
        rememberLocale("pt-br");
        try {
            const env = buildEnvelope({
                env: baseEnv,
                stateKeys: [],
                agentVersion: 1,
                input: "x",
                output: "y\n",
                dump: baseDump,
                helpers: "sh.run - run shell command",
            });
            expect(env).toContain("## [AJUDANTES]");
        }
        finally {
            resetLiveLocaleForTests();
        }
    });
    it("RF-330-b: pt-br REFLECTION section emits REFLEXÃO header (parser matches canonical body)", () => {
        rememberLocale("pt-br");
        try {
            const env = buildEnvelope({
                env: baseEnv,
                stateKeys: [],
                agentVersion: 1,
                input: "x",
                output: "y\n",
                dump: baseDump,
                reflection: "action: ok",
            });
            expect(env).toContain("## [REFLEXÃO]");
            // RF-77 + RF-IO-14-LOCALE: pt-br locale renders the localized notice prefix.
            expect(env).toContain("[aviso]");
            // No English marker leak
            expect(env).not.toContain("[REFLECTION_NOTICE]");
            expect(env).not.toContain("[NOTICE_DE_REFLEXÃO]");
        }
        finally {
            resetLiveLocaleForTests();
        }
    });
    it("RF-330-b: locale switch from en-us to pt-br re-renders headers correctly", () => {
        const base = {
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "x",
            output: "y\n",
            dump: baseDump,
        };
        // Start in en-us (global beforeEach set the cache for the current cwd = tmpDir)
        const en = buildEnvelope(base);
        expect(en).toContain("## [ENV]");
        expect(en).not.toContain("## [AMBIENTE]");
        // Switch to pt-br (rememberLocale writes to <tmpDir>/.agent/polyrepl-state.json
        // — the cwd is the isolated tmpDir, so the project's real state file is safe).
        rememberLocale("pt-br", tmpDir);
        try {
            const pt = buildEnvelope(base);
            expect(pt).toContain("## [AMBIENTE]");
            expect(pt).not.toContain("## [ENV]");
        }
        finally {
            resetLiveLocaleForTests();
        }
    });
});
// RF-330-b / RF-348: parser resilience. Even when the rendered envelope
// uses the localized pt-br labels (`## [AMBIENTE]`, `## [ESTADO]`, etc.),
// the parser (parseEnvelopeSections + sectionBody, used internally by
// buildCollapsedPreview) MUST still recognize them as canonical English
// sections so that the collapsed preview doesn't show empty fields.
describe("RF-330-b: parser still recognizes localized labels (canonical reverse-map)", () => {
    it("RF-330-b: pt-br envelope is parsed back into canonical English sections", () => {
        rememberLocale("pt-br");
        try {
            const env = buildEnvelope({
                env: baseEnv,
                stateKeys: ["a"],
                agentVersion: 1,
                input: "print('x')",
                output: "x\n",
                dump: baseDump,
                reflection: "action: ok",
                context: "ctx",
            });
            const preview = buildCollapsedPreview(env, "python");
            // The source envelope is in pt-br, so the CONTEXT section renders as
            // "## [CONTEXTO]". The preview shows the narrative ONLY if the parser
            // resolved that localized header back to canonical CONTEXT - which is
            // exactly what this test guards.
            expect(preview).toContain("ctx");
            expect(preview).toContain("ctrl+o to expand");
            // The metadata summary is the FALLBACK path (no narrative) - it must
            // still surface env + state + counts for a context-less envelope.
            const noCtx = buildEnvelope({
                env: baseEnv,
                stateKeys: ["a"],
                agentVersion: 1,
                input: "print('x')",
                output: "x\n",
                dump: baseDump,
                reflection: "action: ok",
            });
            const fallback = buildCollapsedPreview(noCtx, "python");
            expect(fallback).toContain("lua=Lua 5.5");
            expect(fallback).toMatch(/AGENT_VERSION=\d+/);
            // INPUT/OUTPUT line counts should still be parsed (they come from the
            // section bodies, which are language-independent).
            expect(fallback).toMatch(/INPUT: \d+ ln/);
            expect(fallback).toMatch(/OUTPUT: \d+ ln/);
        }
        finally {
            resetLiveLocaleForTests();
        }
    });
    it("RF-330-b: collapsed preview header names active REPL correctly even with localized sections", () => {
        rememberLocale("pt-br");
        try {
            const env = buildEnvelope({
                env: baseEnv,
                stateKeys: ["a"],
                agentVersion: 1,
                input: "x",
                output: "y\n",
                dump: baseDump,
            });
            const preview = buildCollapsedPreview(env, "python");
            const lines = preview.split("\n").filter((l) => l.trim().length > 0);
            expect(lines[0]).toBe("## [PYREPL]");
        }
        finally {
            resetLiveLocaleForTests();
        }
    });
    // ===========================================================================
    // RF-IO-14-LOCALE/MARKER/SWITCH: REFLECTION_NOTICE per active locale.
    // The bug: getReflectionNotice() used t("reflection.notice.en") regardless of
    // active locale and cached the value, so pt-br mode always saw English text.
    // The fix: renderer uses t("reflection.notice") (auto-resolves to active locale),
    // no module-load cache, and the catalogs use a single "reflection.notice" key.
    // ===========================================================================
    describe("buildEnvelope — REFLECTION_NOTICE per active locale (RF-IO-14-LOCALE)", () => {
        it("RF-IO-14-LOCALE: en-us locale resolves reflection.notice with [notice] prefix", () => {
            rememberLocale("en-us");
            try {
                const notice = getReflectionNotice();
                expect(notice.startsWith("[notice]")).toBe(true);
                // Body must be in English
                expect(notice).toContain("reflective guidance");
            }
            finally {
                resetLiveLocaleForTests();
            }
        });
        it("RF-IO-14-MARKER: pt-br locale resolves reflection.notice with [aviso] prefix", () => {
            rememberLocale("pt-br");
            try {
                const notice = getReflectionNotice();
                expect(notice.startsWith("[aviso]")).toBe(true);
                // Body must be in pt-br (Portuguese)
                expect(notice).toContain("orientação reflexiva");
                expect(notice).not.toContain("reflective guidance");
            }
            finally {
                resetLiveLocaleForTests();
            }
        });
        it("RF-IO-14-SWITCH: switching from en-us to pt-br updates the notice on the very next call (no stale cache)", () => {
            rememberLocale("en-us");
            const en = getReflectionNotice();
            expect(en.startsWith("[notice]")).toBe(true);
            rememberLocale("pt-br");
            const pt = getReflectionNotice();
            expect(pt.startsWith("[aviso]")).toBe(true);
            expect(pt).not.toBe(en);
            resetLiveLocaleForTests();
        });
        it("RF-IO-14-SWITCH: switching from pt-br to en-us restores the English notice", () => {
            rememberLocale("pt-br");
            const pt = getReflectionNotice();
            expect(pt.startsWith("[aviso]")).toBe(true);
            rememberLocale("en-us");
            const en = getReflectionNotice();
            expect(en.startsWith("[notice]")).toBe(true);
            expect(en).not.toBe(pt);
            resetLiveLocaleForTests();
        });
        it("RF-IO-14-LOCALE: buildEnvelope in pt-br emits localized REFLEXÃO header AND [aviso] notice prefix", () => {
            rememberLocale("pt-br");
            try {
                const env = buildEnvelope({
                    env: baseEnv,
                    stateKeys: [],
                    agentVersion: 1,
                    input: "x",
                    output: "y\n",
                    dump: baseDump,
                    reflection: "action: ok",
                });
                expect(env).toContain("## [REFLEXÃO]");
                expect(env).toContain("[aviso]");
                // No English marker leak
                expect(env).not.toContain("[REFLECTION_NOTICE]");
                expect(env).not.toContain("[NOTICE_DE_REFLEXÃO]");
            }
            finally {
                resetLiveLocaleForTests();
            }
        });
        it("RF-IO-14-LOCALE: buildEnvelope in en-us emits English [REFLECTION] header AND [notice] marker", () => {
            rememberLocale("en-us");
            try {
                const env = buildEnvelope({
                    env: baseEnv,
                    stateKeys: [],
                    agentVersion: 1,
                    input: "x",
                    output: "y\n",
                    dump: baseDump,
                    reflection: "action: ok",
                });
                expect(env).toContain("## [REFLECTION]");
                expect(env).toContain("[notice]");
            }
            finally {
                resetLiveLocaleForTests();
            }
        });
    });
});
