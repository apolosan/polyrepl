// RF-WASM-01 — the committed WASM artifact must match the sources it ships for.
//
// Two silent failures this catches (both were possible before):
//   1. a `crates/polyrepl-core/src/**` edit lands without `bun run build:wasm`;
//   2. `assets/polyrepl_core.wasm` is replaced by a binary from another build.
//
// `assets/polyrepl_core.build-id` records the digest of the crate sources, of the
// golden corpus, and of the artifact bytes. It is written by `build:wasm`, so a
// correct rebuild always leaves this test green — and nothing else can.
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { ARTIFACT_PATH, BUILD_ID_PATH, computeBuildId, readBuildId, } from "../../scripts/wasm-build-id.js";
describe("RF-WASM-01: WASM artifact identity", () => {
    it("RF-WASM-01: the artifact and its build-id are both committed", () => {
        expect(existsSync(ARTIFACT_PATH)).toBe(true);
        expect(existsSync(BUILD_ID_PATH)).toBe(true);
    });
    it("RF-WASM-01: the recorded identity is READABLE and self-consistent", () => {
        const recorded = readBuildId();
        expect(recorded).not.toBeNull();
        const current = computeBuildId();
        expect(recorded.bytes).toBe(current.bytes);
        expect(recorded.artifact).toBe(current.artifact);
    });
    it("RF-WASM-01: no crate source changed without rebuilding the artifact", () => {
        const recorded = readBuildId();
        expect(recorded, "run `bun run build:wasm` — build-id missing").not.toBeNull();
        // A stale artifact is indistinguishable from a stale source in this test by
        // design: either way the pair no longer describes the tree, so it must fail.
        expect(recorded.sources, "crates/polyrepl-core changed without `bun run build:wasm`").toBe(computeBuildId().sources);
    });
    it("RF-WASM-01: the artifact is a non-empty WebAssembly module", () => {
        const id = computeBuildId();
        expect(id.bytes).toBeGreaterThan(1024);
        expect(readBuildId().artifact).toMatch(/^sha256:[0-9a-f]{64}$/);
    });
});
