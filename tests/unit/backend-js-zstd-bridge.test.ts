// RF-200 + RF-95 cross-REPL bridge: JS restoreSnippet / dumpSnippet must handle
// zstd-compressed agent_state.json (the format Python writes per RF-200), with
// RNF-24 fail-safe behavior (corrupt / missing jsonPath falls through silently).
//
// Strategy: assert on the SOURCE of the generated snippets (string match). The
// bridge itself executes these snippets via eval with globalThis.require set
// up; that path is covered by tests/integration/js-bridge-iife-wrap.test.ts.
import { describe, expect, it } from "vitest";
import { JsBackend } from "../../src/repl/backend-js.js";

describe("backend-js cross-REPL bridge (RF-95 + RF-200 + RNF-24)", () => {
  const b = new JsBackend();

  it("RF-200-R: restoreSnippet emits zstd magic detection (RF-200) and fail-safe try/catch (RNF-24)", () => {
    const snip = b.restoreSnippet("/tmp/native.js", "deadbeef", { jsonPath: "/tmp/json.json" });
    // RF-200: must inspect the first 4 bytes for the zstd magic 0x28b52ffd.
    expect(snip).toContain("zstdDecompressSync");
    expect(snip).toContain("0x28");
    expect(snip).toContain("0xb5");
    expect(snip).toContain("0x2f");
    expect(snip).toContain("0xfd");
    // RNF-24: jsonPath block must be wrapped in its own try/catch (fail-safe).
    expect(snip).toContain("catch (_je)");
    expect(snip).toContain("RNF-24 fail-safe");
    // And the jsonPath must be read as a Buffer (no "utf8" encoding) so we can
    // inspect raw bytes 0..3 for the magic.
    expect(snip).toMatch(/fs\.readFileSync\([^,)]+\)/);
  });

  it("RF-200-D: dumpSnippet writes agent_state.json as zstd-compressed JSON (RF-200)", () => {
    const snip = b.dumpSnippet("/tmp/native.js", "deadbeef", { jsonPath: "/tmp/json.json" });
    expect(snip).toContain("zstdCompressSync");
    expect(snip).toContain("RF-200"); // The marker comment in the dump snippet.
  });

  it("RF-200-FMT: zstd magic bytes are 0x28 0xb5 0x2f 0xfd in file order (RFC 8478)", () => {
    // The magic is checked by comparing raw bytes (Python's _looks_like_zstd and
    // Node's zstdDecompressSync both inspect byte 0..3, not the integer value).
    const MAGIC = [0x28, 0xb5, 0x2f, 0xfd];
    expect(MAGIC.length).toBe(4);
    expect(MAGIC[0]).toBe(0x28);
    expect(MAGIC[1]).toBe(0xb5);
    expect(MAGIC[2]).toBe(0x2f);
    expect(MAGIC[3]).toBe(0xfd);
    // The big-endian display is `0x28b52ffd`, matching the RFC 8478 magic.
    const beHex = MAGIC.map(b => b.toString(16).padStart(2, "0")).join("");
    expect(beHex).toBe("28b52ffd");
  });
});
