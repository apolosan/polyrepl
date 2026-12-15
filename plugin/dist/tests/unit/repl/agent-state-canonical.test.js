// tests/unit/repl/agent-state-canonical.test.ts
// RF-AGENT-STATE-01..08: canonical AGENT_STATE schema + adapter surface
// (legacy detection, migration, multi-backend round-trip).
// Plan reference: docs/GENERAL_FIX_PLAN.md §3.1 (Memento + Adapter).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as fsP from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
describe("agent_state canonical schema (RF-AGENT-STATE-01..08)", () => {
    let tmpDir;
    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-agent-state-"));
    });
    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });
    it("RF-AGENT-STATE-01: writeCanonical + readCanonical round-trip preserves primitives", async () => {
        const target = path.join(tmpDir, "agent_state.json");
        const { writeCanonical, readCanonical } = await import("../../../src/repl/agent-state.js");
        const doc = {
            version: 1,
            backend: "lua",
            created_at: "2026-10-25T02:00:00.000Z",
            data: { x: 1, name: "alpha", nested: { flag: true, list: [1, 2, 3] } },
        };
        await writeCanonical(target, doc);
        const loaded = await readCanonical(target);
        expect(loaded).toEqual(doc);
    });
    it("RF-AGENT-STATE-02: readCanonical refuses unknown schema version", async () => {
        const target = path.join(tmpDir, "agent_state.json");
        const { readCanonical } = await import("../../../src/repl/agent-state.js");
        fs.writeFileSync(target, JSON.stringify({ version: 99, backend: "lua", created_at: "x", data: {} }));
        await expect(readCanonical(target)).rejects.toThrow(/version/i);
    });
    it("RF-AGENT-STATE-03: type-tagged wrappers round-trip for non-JSON values", async () => {
        const target = path.join(tmpDir, "agent_state.json");
        const { writeCanonical, readCanonical, typeTag } = await import("../../../src/repl/agent-state.js");
        const tagged = typeTag("fn", { id: "abc123", arity: 2 });
        const doc = {
            version: 1,
            backend: "lua",
            created_at: "2026-10-25T02:00:00.000Z",
            data: { handler: tagged },
        };
        await writeCanonical(target, doc);
        const loaded = await readCanonical(target);
        expect(loaded).toEqual(doc);
        expect(loaded.data.handler).toMatchObject({ __type: "fn", id: "abc123", arity: 2 });
    });
    it("RF-AGENT-STATE-04: isLegacyFormat returns true for raw AGENT_STATE={...} dump", async () => {
        const { isLegacyFormat } = await import("../../../src/repl/agent-state.js");
        expect(isLegacyFormat("AGENT_STATE={x=1}\n")).toBe(true);
        expect(isLegacyFormat('{"version":1,"backend":"lua","data":{}}')).toBe(false);
        expect(isLegacyFormat("")).toBe(false);
    });
    it("RF-AGENT-STATE-05: parseLegacy extracts top-level keys + scalars (best-effort)", async () => {
        const { parseLegacyDump } = await import("../../../src/repl/agent-state.js");
        const keys = parseLegacyDump('AGENT_STATE={x=1,name="alpha",list={1,2,3}}\n');
        expect(keys).toEqual({ x: 1, name: "alpha", list: [1, 2, 3] });
    });
    it("RF-AGENT-STATE-06: migrateLegacyToCanonical preserves keys and tags backend", async () => {
        const target = path.join(tmpDir, "agent_state.json");
        const { migrateLegacyToCanonical, readCanonical } = await import("../../../src/repl/agent-state.js");
        fs.writeFileSync(target, 'AGENT_STATE={x=1,name="alpha"}\n');
        const backend = await migrateLegacyToCanonical(target, "lua");
        expect(backend).toBe("lua");
        const loaded = await readCanonical(target);
        expect(loaded.backend).toBe("lua");
        expect(loaded.data).toMatchObject({ x: 1, name: "alpha" });
        expect(loaded.version).toBe(1);
    });
    it("RF-AGENT-STATE-07: round-trip across all supported backend labels", async () => {
        const { writeCanonical, readCanonical } = await import("../../../src/repl/agent-state.js");
        for (const backend of ["lua", "python", "js", "julia", "lisp"]) {
            const target = path.join(tmpDir, `agent_state.${backend}.json`);
            const doc = {
                version: 1,
                backend,
                created_at: "2026-10-25T02:00:00.000Z",
                data: { counter: 0, lang: backend },
            };
            await writeCanonical(target, doc);
            const loaded = await readCanonical(target);
            expect(loaded.backend).toBe(backend);
            expect(loaded.data.lang).toBe(backend);
        }
    });
    it("RF-AGENT-STATE-08: writeCanonical refuses to overwrite a legacy dump without migrateLegacyToCanonical", async () => {
        const target = path.join(tmpDir, "agent_state.json");
        const { writeCanonical } = await import("../../../src/repl/agent-state.js");
        fs.writeFileSync(target, 'AGENT_STATE={legacy=true}\n');
        // Direct write must throw because the file is not in canonical format.
        await expect(writeCanonical(target, {
            version: 1,
            backend: "lua",
            created_at: "2026-10-25T02:00:00.000Z",
            data: { x: 1 },
        })).rejects.toThrow(/legacy/i);
        await fsP.unlink(target);
    });
});
