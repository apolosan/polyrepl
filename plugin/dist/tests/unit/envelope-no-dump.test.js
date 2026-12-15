// RF-UX-NODUMP-01..03: the [DUMP] envelope section is removed from EVERY REPL.
//
// RED-first (AGENTS.md Restriction 2): written before the implementation.
//
// WHY: the [DUMP] section (snapshot bookkeeping: path/bytes/key count) carries
// no value for the reader of the envelope — the Memento snapshot itself keeps
// working; only the section display is retired. One central change in
// buildEnvelopeSections must therefore kill the section for all six backends
// (Lua, Python, JavaScript, Julia, Shell, Lisp).
//
// Pattern (design-patterns MCP, api-versioning 92%): the WRITER stops emitting
// the legacy section while the PARSER stays tolerant of it, so envelopes from
// older sessions still parse.
//
// Contract:
//   RF-UX-NODUMP-01  no backend's envelope contains `## [DUMP]`
//   RF-UX-NODUMP-02  buildEnvelopeSections never reports a "DUMP" label
//                    (given a dump payload), and END stays the last section
//   RF-UX-NODUMP-03  the dump BODY never leaks into the envelope text
import { describe, expect, it } from "vitest";
import { buildCollapsedPreview, buildEnvelope, buildEnvelopeSections } from "../../src/repl/envelope.js";
const DUMP_OK = { ok: true, path: "/tmp/snap.json", bytes: 512, keyCount: 3 };
const DUMP_ERR = { ok: false, reason: "io.open failed" };
/** One envelope input per backend — the six REPLs share this builder. */
const PER_BACKEND = [
    ["lua", { lua: "Lua 5.5", rep: "lua5.5 -i", polyrepl: "0.24.0" }],
    ["python", { lang: "python", py: "3.13.2", ipykernel: "7.3.0", jc: "8.9.1", zmq: "27.2.0", rep: "uv", polyrepl: "0.24.0" }],
    ["js", { lang: "js", node: "24.16.0", rep: "node bridge.mjs", polyrepl: "0.24.0" }],
    ["julia", { lang: "julia", node: "1.10.0", rep: "julia", polyrepl: "0.24.0" }],
    ["lisp", { lang: "lisp", node: "24.16.0", rep: "sbcl", polyrepl: "0.24.0" }],
    ["shell", { lang: "shell", bash: "5.2.15", node: "24.16.0", rep: "sh bridge", polyrepl: "0.24.0" }],
];
describe("RF-UX-NODUMP: the [DUMP] envelope section is gone from every REPL", () => {
    it("RF-UX-NODUMP-01: no backend's envelope contains `## [DUMP]` (ok dump payload)", () => {
        for (const [name, env] of PER_BACKEND) {
            const envelope = buildEnvelope({
                env: env,
                stateKeys: ["a"],
                agentVersion: 2,
                input: "print(1)",
                output: "1",
                context: "narrative",
                dump: DUMP_OK,
            });
            expect(envelope, `${name} envelope still renders [DUMP]`).not.toContain("## [DUMP]");
            expect(envelope, `${name} envelope still renders the canonical [DUMP]`).not.toContain("[DUMP]");
            // END must still close the envelope.
            expect(envelope, `${name} envelope lost its closing [END]`).toContain("## [END]");
        }
    });
    it("RF-UX-NODUMP-01b: a FAILED dump payload renders no section either", () => {
        const envelope = buildEnvelope({
            env: PER_BACKEND[1][1],
            stateKeys: ["a"],
            agentVersion: 2,
            input: "print(1)",
            output: "1",
            dump: DUMP_ERR,
        });
        expect(envelope).not.toContain("DUMP");
        expect(envelope).not.toContain("ERROR io.open failed");
    });
    it("RF-UX-NODUMP-02: sections never report a DUMP label and END stays last", () => {
        for (const [name, env] of PER_BACKEND) {
            const sections = buildEnvelopeSections({
                env: env,
                stateKeys: ["a"],
                agentVersion: 2,
                input: "print(1)",
                output: "1",
                context: "narrative",
                dump: DUMP_OK,
            });
            const labels = sections.map((s) => s.label);
            expect(labels, `${name} sections still list DUMP`).not.toContain("DUMP");
            expect(labels.at(-1), `${name} sections must still end with END`).toBe("END");
            expect(labels, `${name} lost the CONTEXT section`).toContain("CONTEXT");
        }
    });
    it("RF-UX-NODUMP-03: the dump BODY never leaks into the envelope text", () => {
        const envelope = buildEnvelope({
            env: PER_BACKEND[0][1],
            stateKeys: ["a"],
            agentVersion: 2,
            input: "print(1)",
            output: "1",
            dump: DUMP_OK,
        });
        expect(envelope).not.toContain("/tmp/snap.json");
        expect(envelope).not.toContain("bytes=512");
        expect(envelope).not.toContain("keys=3");
    });
    it("RF-UX-NODUMP-04: a legacy envelope carrying [DUMP] still PARSES (reader tolerance)", () => {
        // api-versioning: old sessions may hold envelopes built before this change;
        // parseEnvelopeSections must resolve them, and buildCollapsedPreview must
        // simply ignore the retired section.
        const legacy = [
            "## [ENV]", "```text", "lang=python", "```", "",
            "## [STATE]", "```text", "AGENT_STATE keys: x (1 entries, AGENT_VERSION=1)", "```", "",
            "## [INPUT]", "```text", "print(1)", "```", "",
            "## [OUTPUT]", "```text", "1", "```", "",
            "## [DUMP]", "```text", "path=/tmp/old.json bytes=9 keys=1", "```", "",
            "## [END]",
        ].join("\n");
        // The parser (via the collapsed preview) must resolve every legacy section
        // instead of choking on the retired one; the retired body is simply ignored.
        const preview = buildCollapsedPreview(legacy, "python");
        expect(preview).toContain("lang=python");
        expect(preview).toContain("ctrl+o to expand");
        expect(preview).not.toContain("/tmp/old.json");
    });
});
