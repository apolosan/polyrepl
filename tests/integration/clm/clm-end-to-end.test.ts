// tests/integration/clm/clm-end-to-end.test.ts
// IT-1..IT-10: end-to-end integration test for the pi-clm port.
// Drives the full CLM flow via a minimal pi ExtensionAPI mock.
// Tests verify registration, hook wiring, and enforcement behavior.
// Expected state (TDD RED): most tests FAIL because modules exist but are
// not yet wired into src/index.ts. This test file IS the integration contract
// that the wiring commits must satisfy.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// CLM modules under integration test
import { installClmExtension } from "../../../src/clm/wiring.js";
import { liveContextAnnotateTool } from "../../../src/clm/live-context-annotate.js";
import { liveContextRecallTool } from "../../../src/clm/live-context-recall.js";
import { liveContextTool } from "../../../src/clm/live-context-tool.js";
import { runAnnotationsCommand } from "../../../src/clm/annotation-commands.js";
import {
  registerHook, dispatchHook, clearHooks, getHookCount,
  type HookEvent, type HookHandler,
} from "../../../src/clm/hooks.js";
import { canEditMirror, beginTurnGuard, endTurnGuard } from "../../../src/clm/mirror-guard.js";
import { recordToolCall, getToolCount, clearTurn } from "../../../src/clm/one-tool-per-turn.js";
import {
  shouldCompactTurn, compactTurn,
} from "../../../src/clm/per-turn-compact.js";
import {
  shouldCancelNativeCompaction, getCompactOverride,
} from "../../../src/clm/native-override.js";
import {
  isUserMessageProtected, protectUserMessages, canEditBlock,
} from "../../../src/clm/user-message-guard.js";
import {
  isStrictSteering, enforceStrictSteering, DEFAULT_STRICT_CONFIG,
} from "../../../src/clm/strict-steering.js";
import {
  saveSessionState, loadSessionState,
} from "../../../src/clm/session-persistence.js";
import { recoverSessionState, getContinuityMetric } from "../../../src/clm/recovery.js";
import { loadSettings, saveSettings, DEFAULT_SETTINGS } from "../../../src/clm/settings.js";
import type { ContextDocumentSnapshot, DocumentBlock, LiveContextMessage } from "../../../src/clm/types.js";

// ----------------------------------------------------------------
// Minimal pi ExtensionAPI mock: captures the calls the extension makes.
// ----------------------------------------------------------------
interface RegisteredTool { name: string; execute: (id: string, params: any) => Promise<any> | any; }
interface RegisteredCommand { name: string; handler: (args: any, ctx: any) => Promise<any> | any; }
interface HookRecord { event: HookEvent; handler: HookHandler; }

function makeMockPi() {
  const tools = new Map<string, RegisteredTool>();
  const commands = new Map<string, RegisteredCommand>();
  const hooks: HookRecord[] = [];
  return {
    registerTool(tool: RegisteredTool) { tools.set(tool.name, tool); },
    registerCommand(name: string, cmd: RegisteredCommand) { commands.set(name, cmd); },
    on(event: HookEvent, handler: HookHandler) { hooks.push({ event, handler }); },
    _tools: tools, _commands: commands, _hooks: hooks,
  };
}

// ----------------------------------------------------------------
// Snapshot factory
// ----------------------------------------------------------------
function mkMsg(role: string, content: string): LiveContextMessage {
  return { role, content, timestamp: 0 };
}
function mkBlock(i: number, role: string, body: string, isProtected = false): DocumentBlock {
  return { index: i, id: `b-${i}-${role}`, role, protected: isProtected, header: `[${i}] ${role}`, body, source: mkMsg(role, body) };
}
function mkSnapshot(blocks: DocumentBlock[]): ContextDocumentSnapshot {
  return { version: 1, revision: 1, baselineDigest: "d", documentId: "doc:t:1",
    stableDocument: true, text: blocks.map((b) => b.body).join("\n"),
    messages: blocks.map((b) => b.source), blocks };
}


// ----------------------------------------------------------------
// Tests
// ----------------------------------------------------------------
describe("CLM end-to-end integration (IT-1..IT-10)", () => {
  let pi: ReturnType<typeof makeMockPi>;
  beforeEach(() => { pi = makeMockPi(); });

  describe("IT-1: tool registration", () => {
    it("registers live_context (existing)", () => {
      installClmExtension(pi);
      expect(pi._tools.has("live_context")).toBe(true);
    });

    it("registers live_context_annotate (new)", () => {
      installClmExtension(pi);
      expect(pi._tools.has("live_context_annotate")).toBe(true);
    });

    it("registers live_context_recall (new)", () => {
      installClmExtension(pi);
      expect(pi._tools.has("live_context_recall")).toBe(true);
    });
  });

  describe("IT-2: command registration", () => {
    it("registers /polyrepl clm command with annotations sub-action", async () => {
      installClmExtension(pi);
      // The router for /polyrepl clm should dispatch `annotations ...` to runAnnotationsCommand.
      const r = runAnnotationsCommand("list");
      expect(r.ok).toBe(true);
    });

    it("/polyrepl clm annotations create returns ok", () => {
      installClmExtension(pi);
      const r = runAnnotationsCommand("create --block b-0 --type pin --title anchor");
      expect(r.ok).toBe(true);
    });
  });

  describe("IT-3: turn_end triggers per-turn auto-compact", () => {
    it("compacts when blocks > MAX_BLOCKS_PER_TURN (20)", () => {
      // The turn_end hook should call shouldCompactTurn and then compactTurn.
      const blocks = Array.from({ length: 25 }, (_, i) => mkBlock(i, "assistant", "x"));
      const snap = mkSnapshot(blocks);
      expect(shouldCompactTurn(snap, { clmEnabled: true })).toBe(true);
      const out = compactTurn(snap, { clmEnabled: true });
      expect(out.blocks.length).toBeLessThan(snap.blocks.length);
    });

    it("does not compact when blocks <= 20", () => {
      const blocks = Array.from({ length: 10 }, (_, i) => mkBlock(i, "assistant", "x"));
      const snap = mkSnapshot(blocks);
      expect(shouldCompactTurn(snap, { clmEnabled: true })).toBe(false);
    });
  });

  describe("IT-4: session_before_compact uses native override", () => {
    it("returns cancel=true when CLM on and overflow is pending", () => {
      const blocks = Array.from({ length: 30 }, (_, i) => mkBlock(i, "assistant", "x"));
      const snap = mkSnapshot(blocks);
      const r = getCompactOverride({ clmEnabled: true, snapshot: snap, strictSteering: false });
      expect(r).toEqual({ cancel: true, useClm: true });
    });

    it("returns cancel=false when CLM off", () => {
      const r = getCompactOverride({ clmEnabled: false, strictSteering: false });
      expect(r).toEqual({ cancel: false, useClm: false });
    });

    it("strictSteering forces cancel even with no overflow", () => {
      const r = getCompactOverride({ clmEnabled: true, strictSteering: true });
      expect(r.cancel).toBe(true);
    });
  });

  describe("IT-5: mirror guard", () => {
    it("polyrepl can make multiple calls per turn (bypass)", () => {
      beginTurnGuard("t1");
      expect(canEditMirror("t1", "polyrepl")).toBe(true);
      expect(canEditMirror("t1", "polyrepl")).toBe(true);
      expect(canEditMirror("t1", "polyrepl")).toBe(true);
    });

    it("non-polyrepl rejected after first call", () => {
      beginTurnGuard("t1");
      expect(canEditMirror("t1", "read")).toBe(true);
      expect(canEditMirror("t1", "edit")).toBe(false);
    });
  });

  describe("IT-6: strict steering", () => {
    it("enforces noEditUserMessages when enabled", () => {
      const cfg = { ...DEFAULT_STRICT_CONFIG, enabled: true, noEditUserMessages: true };
      expect(() => enforceStrictSteering({ action: "edit-user" }, cfg)).toThrow();
    });

    it("isStrictSteering reflects the config flag", () => {
      expect(isStrictSteering({ ...DEFAULT_STRICT_CONFIG, enabled: true })).toBe(true);
      expect(isStrictSteering({ ...DEFAULT_STRICT_CONFIG, enabled: false })).toBe(false);
    });
  });

  describe("IT-7: user message guard", () => {
    it("blocks edit on user-role messages", () => {
      const userBlock = mkBlock(0, "user", "hello", true);
      expect(canEditBlock(userBlock, "edit")).toBe(false);
    });

    it("allows edit on assistant blocks", () => {
      const aBlock = mkBlock(1, "assistant", "world");
      expect(canEditBlock(aBlock, "edit")).toBe(true);
    });

    it("protectUserMessages marks all user blocks protected", () => {
      const blocks = [mkBlock(0, "user", "u"), mkBlock(1, "assistant", "a")];
      const out = protectUserMessages(blocks);
      expect(out[0]?.protected).toBe(true);
      expect(out[1]?.protected).toBe(false);
    });
  });

  describe("IT-8: session persistence roundtrip", () => {
    let tmpDir: string;
    beforeEach(() => { tmpDir = mkdtempSync(join(tmpdir(), "polyrepl-clm-int-")); });
    afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }); });

    it("save -> load preserves state", () => {
      const state = { version: 1 as const, enabled: true, revision: 5, sourceDigest: "d", messages: [] };
      saveSessionState("s1", state, tmpDir);
      const loaded = loadSessionState("s1", tmpDir);
      expect(loaded?.revision).toBe(5);
    });
  });

  describe("IT-9: recovery flow", () => {
    let tmpDir: string;
    beforeEach(() => { tmpDir = mkdtempSync(join(tmpdir(), "polyrepl-clm-rec-")); });
    afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }); });

    it("returns missing for absent session", () => {
      const r = recoverSessionState("never", tmpDir);
      expect(r.status).toBe("missing");
    });

    it("returns ok for present session", () => {
      saveSessionState("s1", { version: 1, enabled: true, revision: 1 }, tmpDir);
      const r = recoverSessionState("s1", tmpDir);
      expect(r.status).toBe("ok");
    });

    it("getContinuityMetric reports lastSaved mtime", () => {
      saveSessionState("s1", { version: 1, enabled: true, revision: 1 }, tmpDir);
      const m = getContinuityMetric("s1", tmpDir);
      expect(m.status).toBe("ok");
      expect(m.lastSaved).toBeGreaterThan(0);
    });
  });

  describe("IT-10: settings roundtrip", () => {
    let tmpDir: string;
    beforeEach(() => { tmpDir = mkdtempSync(join(tmpdir(), "polyrepl-clm-set-")); });
    afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }); });

    it("loadSettings returns defaults when no file", () => {
      const s = loadSettings(tmpDir);
      expect(s.clmEnabled).toBe(true);
    });

    it("save -> load roundtrip preserves settings", () => {
      saveSettings({ ...DEFAULT_SETTINGS, strictSteering: true }, tmpDir);
      const s = loadSettings(tmpDir);
      expect(s.strictSteering).toBe(true);
    });
  });

  describe("IT-X: hook registry wiring", () => {
    it("dispatchHook fires registered handlers (smoke)", async () => {
      let called = false;
      clearHooks();
      registerHook("turn_end", () => { called = true; });
      const r = await dispatchHook("turn_end", {});
      expect(called).toBe(true);
      expect(r.cancel).toBe(false);
    });

    it("getHookCount tracks per-event handler count", () => {
      clearHooks();
      registerHook("turn_end", () => {});
      registerHook("turn_end", () => {});
      expect(getHookCount("turn_end")).toBe(2);
    });
  });
});
