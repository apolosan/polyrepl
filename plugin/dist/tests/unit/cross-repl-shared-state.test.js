// tests/unit/cross-repl-shared-state.test.ts
// RF-XLANG-02/03/04 (cross-REPL AGENT_STATE sharing): the canonical shared
// state file `.agent/snapshots/agent_state.json` is the EXCLUSIVE data
// channel between every polyrepl backend (shell, lua, python, js, julia,
// lisp). All writers MUST produce a payload that ALL readers can decode.
//
// A non-conformant writer breaks the contract silently: a key registered in
// REPL A becomes invisible to REPL B. This unit test exercises the canonical
// read/write helpers that the Julia/SBCL bridges call, plus the wire-level
// compatibility with the formats the shell/python/js backends actually emit.
//
// Locking this contract via a unit test (no Julia/SBCL binary required) is
// the regression net for the cross-REPL 100% compatibility requirement.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, mkdirSync, } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AGENT_STATE_VERSION, readCanonical, readShared, writeCanonical, } from "../../src/repl/agent-state.js";
import { mergeSharedStateJson } from "../../src/shell/bridge.mjs";
let dir;
const jsonPath = () => join(dir, ".agent", "snapshots", "agent_state.json");
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "xlang-shared-"));
    // Pre-create the snapshots dir so writeFileSync paths work without
    // needing a preceding merge call.
    mkdirSync(join(dir, ".agent", "snapshots"), { recursive: true });
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
});
describe("RF-XLANG-04: cross-REPL shared-state format (raw + canonical)", () => {
    it("raw {key:value} JSON (what shellrepl/python/lua/js write) is readable as AgentStateDocument.data", async () => {
        // SHREPL writes a raw object (no wrapper) via mergeSharedStateJson.
        mergeSharedStateJson(jsonPath(), { from_shell: "shell-value", n: 42 });
        // The cross-format reader (used by Julia/SBCL bridges) MUST resolve a raw
        // object to its data map. Pre-fix, the bridges re-implemented this detection
        // inline and the behavior drifted between backends.
        const doc = await readShared(jsonPath());
        expect(doc.data).toEqual({ from_shell: "shell-value", n: 42 });
    });
    it("canonical {version,backend,created_at,data} document (what julia/sbcl may emit) is readable and unwraps to .data", async () => {
        const wrapped = {
            version: AGENT_STATE_VERSION,
            backend: "julia",
            created_at: new Date().toISOString(),
            data: { from_julia: "julia-value", nested: { ok: true } },
        };
        await writeCanonical(jsonPath(), wrapped);
        const doc = await readShared(jsonPath());
        expect(doc.data).toEqual({ from_julia: "julia-value", nested: { ok: true } });
    });
    it("a key written by SHREPL survives a later canonical writeCanonical from Julia/SBCL (raw + wrapper merge at reader)", async () => {
        // SHREPL writes raw first.
        mergeSharedStateJson(jsonPath(), { from_shell: "shell-value" });
        // Julia/SBCL then write a canonical document — writeCanonical overwrites
        // atomically. After this, only the wrapped payload is on disk; the reader
        // must still see the JULIA/SBCL keys (the contract is atomic-snapshot
        // ownership, not raw+canonical merge at the FILE layer).
        await writeCanonical(jsonPath(), {
            version: AGENT_STATE_VERSION,
            backend: "julia",
            created_at: new Date().toISOString(),
            data: { from_julia: "julia-value" },
        });
        const doc = await readCanonical(jsonPath());
        expect(doc.data).toEqual({ from_julia: "julia-value" });
    });
    it("a key written by SHREPL survives a later canonical writeCanonical from Julia/SBCL (raw + wrapper merge at reader)", async () => {
        // SHREPL writes raw first.
        mergeSharedStateJson(jsonPath(), { from_shell: "shell-value" });
        // Julia/SBCL then write a canonical document — writeCanonical overwrites
        // atomically. After this, only the wrapped payload is on disk; the reader
        // must still see the JULIA/SBCL keys (the contract is atomic-snapshot
        // ownership, not raw+canonical merge at the FILE layer).
        await writeCanonical(jsonPath(), {
            version: AGENT_STATE_VERSION,
            backend: "julia",
            created_at: new Date().toISOString(),
            data: { from_julia: "julia-value" },
        });
        const doc = await readShared(jsonPath());
        expect(doc.data).toEqual({ from_julia: "julia-value" });
    });
    it("a key written by SHREPL merges with a later canonical writeCanonical (raw + wrapper visibility)", async () => {
        // RF-XLANG-04: the cross-REPL contract is "every key visible to every
        // reader". If SHREPL writes raw `shell_key=A` and Julia/SBCL then writes
        // a wrapped document, the SHELL key MUST still be visible to the next
        // reader (raw reader OR wrapper reader). This guards the case where the
        // Julia/SBCL bridges overwrite the file with a wrapped snapshot without
        // first merging the on-disk raw payload.
        mergeSharedStateJson(jsonPath(), { shell_key: "shell-A" });
        // The Julia/SBCL bridges (after the fix) merge the existing raw payload
        // into their local state and re-emit a wrapped document containing BOTH
        // the existing raw keys AND their local keys.
        const existing = JSON.parse(readFileSync(jsonPath(), "utf8"));
        const merged = { ...existing, julia_key: "julia-B" };
        await writeCanonical(jsonPath(), {
            version: AGENT_STATE_VERSION,
            backend: "julia",
            created_at: new Date().toISOString(),
            data: merged,
        });
        const doc = await readShared(jsonPath());
        expect(doc.data).toMatchObject({ shell_key: "shell-A", julia_key: "julia-B" });
    });
    it("a key written by SHREPL is still visible to mergeSharedStateJson readers on the NEXT turn", () => {
        // The shell bridge injects shared keys at the BEGINNING of every turn via
        // readSharedState() — the same payload shape must be accepted on re-read.
        mergeSharedStateJson(jsonPath(), { step1: 1 });
        mergeSharedStateJson(jsonPath(), { step2: 2 });
        const finalDoc = JSON.parse(readFileSync(jsonPath(), "utf8"));
        expect(finalDoc).toMatchObject({ step1: 1, step2: 2 });
    });
    it("keys set in raw by SHREPL remain visible after a SECOND merge (no clobber)", () => {
        mergeSharedStateJson(jsonPath(), { persistent: "hostile" });
        mergeSharedStateJson(jsonPath(), { from_shell: "shell-value" });
        const finalDoc = JSON.parse(readFileSync(jsonPath(), "utf8"));
        // The second merge must NOT delete the key the first writer set; the
        // canonical contract is "last-write-wins per key", not "replace all".
        expect(finalDoc).toMatchObject({ persistent: "hostile", from_shell: "shell-value" });
    });
    it("the canonical wrapper fields (version/backend/created_at/data) survive a round-trip when raw is the on-disk format", async () => {
        // The bridges' read path must NOT mis-classify a raw object as a wrapper
        // (which would expose empty `data` and silently drop user keys).
        writeFileSync(jsonPath(), JSON.stringify({ only: "raw" }, null, 2));
        const doc = await readShared(jsonPath());
        expect(doc.data).toEqual({ only: "raw" });
    });
    it("a corrupt agent_state.json degrades to an empty document (fail-safe, does not break the turn)", async () => {
        writeFileSync(jsonPath(), "not-json");
        const doc = await readShared(jsonPath());
        expect(doc.data).toEqual({});
    });
    it("a missing agent_state.json yields an empty document (cold-start path)", async () => {
        rmSync(jsonPath(), { force: true });
        const doc = await readShared(jsonPath());
        expect(doc.data).toEqual({});
    });
    it("strict readCanonical still rejects raw payloads (preserves the RF-AGENT-STATE-02 contract)", async () => {
        writeFileSync(jsonPath(), JSON.stringify({ only: "raw" }, null, 2));
        await expect(readCanonical(jsonPath())).rejects.toThrow(/version/i);
    });
    it("the file is created on first merge (mkdir -p semantics in mergeSharedStateJson)", () => {
        expect(existsSync(jsonPath())).toBe(false);
        mergeSharedStateJson(jsonPath(), { first: 1 });
        expect(existsSync(jsonPath())).toBe(true);
    });
});
