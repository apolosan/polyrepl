import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MirrorStore, PREFIX, safeSessionId } from "../../../src/clm/mirror-store.js";
describe("clm/mirror-store (F-01, RF-CLM-003)", () => {
    let work;
    beforeEach(() => { work = mkdtempSync(join(tmpdir(), "clm-test-")); });
    afterEach(() => { rmSync(work, { recursive: true, force: true }); });
    it("F-01/P-01: prefix is polyrepl-specific", () => {
        expect(PREFIX).toBe("pi-clm-polyrepl-");
        expect(PREFIX).not.toContain("pi-live-context-");
    });
    it("F-01: store creates a directory with the polyrepl-specific prefix", async () => {
        const store = await MirrorStore.create({ sessionId: "sess-abc", baseDir: work });
        expect(store.directory).toContain(PREFIX);
        expect(store.directory).not.toContain("pi-live-context-");
        expect(existsSync(store.directory)).toBe(true);
        await store.cleanup();
    });
    it("RF-W2.1: same session shares a directory but cleanup waits for every lease", async () => {
        const a = await MirrorStore.create({ sessionId: "shared", baseDir: work });
        const b = await MirrorStore.create({ sessionId: "shared", baseDir: work });
        expect(b.directory).toBe(a.directory);
        await a.write("hello from a");
        expect(await b.read()).toBe("hello from a");
        await a.cleanup();
        expect(existsSync(b.directory)).toBe(true);
        expect(await b.read()).toBe("hello from a");
        await b.cleanup();
        expect(existsSync(a.directory)).toBe(false);
    });
    it("RF-W2.2: concurrent writes use isolated temp files and leave a complete final value", async () => {
        const a = await MirrorStore.create({ sessionId: "write-race", baseDir: work });
        const b = await MirrorStore.create({ sessionId: "write-race", baseDir: work });
        await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? a : b).write("payload-" + i)));
        expect(await a.read()).toMatch(/^payload-\d+$/);
        await a.cleanup();
        await b.cleanup();
    });
    it("RF-CLM-003: write persists text; read returns it", async () => {
        const store = await MirrorStore.create({ sessionId: "w1", baseDir: work });
        await store.write("hello mirror");
        expect(await store.read()).toBe("hello mirror");
        await store.cleanup();
    });
    it("RF-CLM-003: read returns undefined when nothing has been written", async () => {
        const store = await MirrorStore.create({ sessionId: "r1", baseDir: work });
        expect(await store.read()).toBeUndefined();
        await store.cleanup();
    });
    it("RF-CLM-003: cleanup is idempotent and removes the last-owned directory", async () => {
        const store = await MirrorStore.create({ sessionId: "c1", baseDir: work });
        await store.write("x");
        await store.cleanup();
        expect(existsSync(store.directory)).toBe(false);
        await store.cleanup();
    });
    it("safeSessionId sanitizes non-safe characters and bounds length", () => {
        expect(safeSessionId("abc/def 123")).toBe("abc-def-123");
        expect(safeSessionId("")).toBe("session");
        expect(safeSessionId("a".repeat(100))).toHaveLength(48);
    });
    it("F-01: directory name never collides with pi-clm default prefix", async () => {
        const store = await MirrorStore.create({ sessionId: "session-X", baseDir: work });
        const dirName = store.directory.split("/").pop() ?? "";
        expect(dirName.startsWith(PREFIX)).toBe(true);
        expect(dirName.includes("pi-live-context-")).toBe(false);
        await store.cleanup();
    });
    it("RF-W2: missing parent directories are created and LIVE_CONTEXT.md path is stable", async () => {
        const baseDir = join(work, ".agent", "clm");
        const store = await MirrorStore.create({ sessionId: "agent-x", baseDir });
        expect(store.directory.startsWith(baseDir)).toBe(true);
        expect(store.directory).toContain("agent-x");
        expect(store.filePath).toMatch(/LIVE_CONTEXT\.md$/);
        await store.cleanup();
    });
});
