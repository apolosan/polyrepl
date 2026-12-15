/**
 * RF-500/501/506/520/521 + RNF-520 (R1 of docs/IMPROVEMENTS_PLAN_UNSUPERVISED_LEARNING_02.md).
 * Pure capability-surface rules: index construction, payload resolution, error-time suggestion,
 * capability telemetry extraction. No REPL, no kernel: these are the rules the wiring depends on.
 */
import { describe, expect, it } from "vitest";
import { CAPS_INDEX_MAX_BYTES, buildCapabilityIndex, capabilityClass, extractCapabilities, resolveHelpersPayload, suggestHelperForError, } from "../../src/repl/capabilities.js";
// The real fleet observed in the live kernel (helpers.catalog() section headers).
const REAL_PACKS = [
    "ast_engine", "data", "dates", "df", "duck", "feeds", "fs", "json", "lcg", "llm", "log",
    "path", "pdf", "pi", "psutil", "resource_limit", "retry", "schedule", "sh", "shell", "state",
    "stats", "text", "time", "traceback_format", "validate", "webextract",
];
const BULK = ["# pyrepl helper catalog", "", ...REAL_PACKS.map((p) => `## ${p}\n- helpers.${p}.something(x) -- summary`)].join("\n");
describe("buildCapabilityIndex (RF-500, RNF-520)", () => {
    it("RF-500: lists every registered pack — a newly added pack cannot be silently omitted", () => {
        const idx = buildCapabilityIndex({ packs: [...REAL_PACKS, "learn"], locale: "en-US" });
        expect(idx).toContain("learn");
        for (const p of REAL_PACKS)
            expect(idx.includes(p)).toBe(true);
    });
    it("RNF-520: stays within the 420-byte budget even with a 40-pack fleet and both locales", () => {
        const wide = [...REAL_PACKS, "learn", "skills", ...Array.from({ length: 10 }, (_, i) => `pack${i}`)];
        for (const locale of ["en-US", "pt-BR"]) {
            const bytes = Buffer.byteLength(buildCapabilityIndex({ packs: wide, locale }), "utf8");
            expect(bytes).toBeLessThanOrEqual(CAPS_INDEX_MAX_BYTES);
        }
    });
    it("RF-500: carries the task→capability mapping, the libhub entry point and the search hint", () => {
        const idx = buildCapabilityIndex({ packs: REAL_PACKS, locale: "en-US" });
        expect(idx).toMatch(/shell\s*→\s*helpers\.sh/);
        expect(idx).toMatch(/tables\s*→\s*helpers\.(df|duck)/);
        expect(idx).toContain("libhub");
        expect(idx).toMatch(/helpers\.search\(/);
    });
});
describe("resolveHelpersPayload (RF-501)", () => {
    it("RF-501: index mode replaces the bulk catalog and never ships both bodies", () => {
        const out = resolveHelpersPayload(BULK, { mode: "index", packs: REAL_PACKS, locale: "en-US" });
        expect(Buffer.byteLength(out, "utf8")).toBeLessThanOrEqual(CAPS_INDEX_MAX_BYTES);
        expect(out).not.toContain("# pyrepl helper catalog");
    });
    it("RF-501: bulk mode returns the catalog byte-identical (kill switch is lossless)", () => {
        expect(resolveHelpersPayload(BULK, { mode: "bulk", packs: REAL_PACKS, locale: "en-US" })).toBe(BULK);
    });
    it("RF-501: an empty/missing catalog degrades to the index instead of an empty section", () => {
        const out = resolveHelpersPayload("", { mode: "index", packs: REAL_PACKS, locale: "en-US" });
        expect(out.length).toBeGreaterThan(0);
        expect(out).toContain("fs");
    });
});
describe("suggestHelperForError (RF-506)", () => {
    const REG = ["fs.read_file", "fs.write_file", "sh.run", "state.set"];
    const realPackError = "AttributeError: helpers has no pack 'ls' \u2014 available: ast_engine, data, dates, df, duck, fs, sh, state";
    it("RF-506: a missing-pack error yields exactly one line naming an existing pack", () => {
        const s = suggestHelperForError(realPackError, REG);
        expect(s).not.toBeNull();
        expect(s.split("\n")).toHaveLength(1);
        expect(s).toMatch(/helpers\.(fs|sh|state)/);
        expect(s).toMatch(/fs/);
    });
    it("RF-506: a misspelled pack is corrected by prefix/typo distance, not by guessing randomly", () => {
        const s = suggestHelperForError("AttributeError: helpers has no pack 'ducks' \u2014 available: df, duck", REG);
        expect(s).not.toBeNull();
        expect(s).toContain("duck");
    });
    it("RF-506: a wrong function on a known pack suggests an existing sibling function", () => {
        const s = suggestHelperForError("AttributeError: module 'helpers.fs' has no attribute 'read_text'", REG);
        expect(s).not.toBeNull();
        expect(s).toMatch(/fs\.(read_file|write_file)/);
    });
    it("RF-506: unrelated failures and clean output produce NO suggestion (no noise)", () => {
        expect(suggestHelperForError("Traceback: TypeError: unsupported operand type(s)", REG)).toBeNull();
        expect(suggestHelperForError("", REG)).toBeNull();
        expect(suggestHelperForError("42\n", REG)).toBeNull();
        expect(suggestHelperForError("KeyError: 'foo'", REG)).toBeNull();
    });
});
describe("extractCapabilities + capabilityClass (RF-520, RF-521)", () => {
    it("RF-520: extracts helper packs, imported libraries and verbs from a real script shape", () => {
        const cap = extractCapabilities("import subprocess, json\nhelpers.fs.read_file('a')\nhelpers.sh.run('ls')\nsubprocess.run(['x'])\n");
        expect(cap.packs.sort()).toEqual(["fs", "sh"]);
        expect(cap.libs).toContain("subprocess");
        expect(cap.verbs).toContain("run");
    });
    it("RF-521: classifies helper-capable work exactly as the plan taxonomy does", () => {
        expect(capabilityClass("open('a','w').write('x')")).toEqual(["file_write"]);
        expect(capabilityClass("subprocess.run(['ls'])")).toEqual(["shell"]);
        expect(capabilityClass("import requests\nrequests.get(u)")).toEqual(["http"]);
        expect(capabilityClass("import json\njson.loads(s)")).toEqual(["structured_parse"]);
        expect(capabilityClass("print(1)")).toEqual([]);
    });
    it("RF-520: is total on adversarial input (no throw, deterministic)", () => {
        for (const src of ["", "\u0000", "helpers.", "import ", "helpers.a.b.c"]) {
            expect(() => extractCapabilities(src)).not.toThrow();
            expect(extractCapabilities(src)).toEqual(extractCapabilities(src));
        }
    });
});
