// tests/unit/backend-python-helpers-load-snapshot.test.ts
//
// RF-FIX-LIB-06: PythonBackend.helpersLoadChunk() emits a stable, parsable
// chunk. Acts as a regression sentinel — any change that breaks `import
// framework` semantics (e.g. accidentally removing the try/except) trips
// this test.
import { describe, expect, it } from "vitest";
import { PythonBackend } from "../../src/repl/backend-python.js";
describe("PythonBackend.helpersLoadChunk (RF-FIX-LIB-06)", () => {
    it("RF-FIX-LIB-06.1: chunk contains import framework + inject_into_namespace globals()", () => {
        const backend = new PythonBackend();
        const chunk = backend.helpersLoadChunk("");
        expect(chunk).toContain("import framework as _framework");
        expect(chunk).toContain("_framework.inject_into_namespace(globals())");
        // The chunk is wrapped in try/except so the bridge degrades to helpers=None
        // instead of crashing the whole start() pipeline.
        expect(chunk).toMatch(/try:/);
        expect(chunk).toMatch(/except Exception:/);
    });
    it("RF-FIX-LIB-06.2: chunk never references the helpersDir at runtime (path-injected via globals)", () => {
        const backend = new PythonBackend();
        const chunk = backend.helpersLoadChunk("");
        // The helpersDir path is in buildGlobalsChunk, not helpersLoadChunk —
        // changing that boundary is the regression we're guarding.
        expect(chunk).not.toMatch(/sys\.path\.insert/);
    });
});
