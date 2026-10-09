// tests/unit/clm/mirror-store.test.ts
// F-01 / P-01: Mirror directory uses prefix 'pi-clm-polyrepl-' (NOT 'pi-live-context-')
// to prevent session collision with the standalone pi-clm extension.
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MirrorStore, PREFIX, safeSessionId } from '../../../src/clm/mirror-store.js';

describe("clm/mirror-store (F-01, RF-CLM-003)", () => {
  let work: string;
  beforeEach(() => { work = mkdtempSync(join(tmpdir(), "clm-test-")); });
  afterEach(() => { rmSync(work, { recursive: true, force: true }); });

  it("F-01/P-01: prefix is 'pi-clm-polyrepl-' (NOT pi-live-context-)", () => {
    expect(PREFIX).toBe("pi-clm-polyrepl-");
    expect(PREFIX).not.toContain("pi-live-context-");
  });

  it("F-01: store creates directory with the polyrepl-specific prefix", async () => {
    const store = await MirrorStore.create({ sessionId: "sess-abc", baseDir: work });
    expect(store.directory).toContain(PREFIX);
    expect(store.directory).not.toContain("pi-live-context-");
    expect(existsSync(store.directory)).toBe(true);
    await store.cleanup();
  });

  it("F-01: collision detection sufixes directory with PID when one already exists", async () => {
    const a = await MirrorStore.create({ sessionId: "shared", baseDir: work });
    const b = await MirrorStore.create({ sessionId: "shared", baseDir: work });
    expect(a.directory).not.toBe(b.directory);
    // Both must survive independently
    expect(existsSync(a.directory)).toBe(true);
    expect(existsSync(b.directory)).toBe(true);
    await a.cleanup();
    await b.cleanup();
  });

  it("RF-CLM-003: write() persists text; read() returns it", async () => {
    const store = await MirrorStore.create({ sessionId: "w1", baseDir: work });
    await store.write("hello mirror");
    expect(await store.read()).toBe("hello mirror");
    await store.cleanup();
  });

  it("RF-CLM-003: read() returns undefined when nothing written", async () => {
    const store = await MirrorStore.create({ sessionId: "r1", baseDir: work });
    expect(await store.read()).toBeUndefined();
    await store.cleanup();
  });

  it("RF-CLM-003: cleanup() removes the directory and is idempotent", async () => {
    const store = await MirrorStore.create({ sessionId: "c1", baseDir: work });
    await store.write("x");
    await store.cleanup();
    expect(existsSync(store.directory)).toBe(false);
    await store.cleanup(); // idempotent — must not throw
  });

  it("safeSessionId: sanitizes non-safe characters", () => {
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
});
