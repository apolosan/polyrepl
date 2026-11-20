// RF-CLM-STD-09..12: deferred section 11.3 Standards items.
// RED first: every assertion fails against the pre-refactor sources.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runAnnotationsCommand } from "../../../src/clm/annotation-commands.js";
import { rememberLocale, resetLiveLocaleForTests } from "../../../src/i18n/index.js";
import * as hooks from "../../../src/clm/hooks.js";

let root = "";
let savedCwd = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "clm-std-"));
  savedCwd = process.cwd();
  process.chdir(root);
  resetLiveLocaleForTests();
});

afterEach(() => {
  process.chdir(savedCwd);
  resetLiveLocaleForTests();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("RF-CLM-STD-09: annotation command strings use the locale catalogs", () => {
  it("RF-CLM-STD-09: pt-br renders localized usage, help and errors", () => {
    rememberLocale("pt-br", root);
    expect(runAnnotationsCommand("show").text).toBe("uso: show <id>");
    expect(runAnnotationsCommand("").text).toContain("ações:");
    expect(runAnnotationsCommand("resolve").text).toBe("resolve exige --id <id>");
  });

  it("RF-CLM-STD-09: en-us keeps the previous literal wording", () => {
    rememberLocale("en-us", root);
    expect(runAnnotationsCommand("show").text).toBe("usage: show <id>");
    expect(runAnnotationsCommand("").text).toContain("actions:");
  });
});

describe("RF-CLM-STD-10: one annotation identity helper", () => {
  it("RF-CLM-STD-10: id generation and session resolution have a single implementation", async () => {
    const mod = await import("../../../src/clm/annotation-identity.js");
    const identity = mod as unknown as {
      makeClmAnnotationId(): string;
      resolveClmAnnotationSession(ctx?: unknown, explicit?: string): string;
    };
    expect(identity.makeClmAnnotationId()).toMatch(/^a-[a-z0-9]+-[a-z0-9]+$/);
    const savedSessionId = process.env.POLYREPL_SESSION_ID;
    delete process.env.POLYREPL_SESSION_ID;
    try {
      expect(identity.resolveClmAnnotationSession(undefined, "explicit-session")).toBe("explicit-session");
    } finally {
      if (savedSessionId !== undefined) process.env.POLYREPL_SESSION_ID = savedSessionId;
    }
    const commands = await import("../../../src/clm/annotation-commands.js");
    const exported = commands as unknown as { makeClmAnnotationId?: unknown; resolveClmAnnotationSession?: unknown };
    expect(typeof exported.makeClmAnnotationId).toBe("function");
    expect(typeof exported.resolveClmAnnotationSession).toBe("function");
  });
});

describe("RF-CLM-STD-11: one debug-log rotation implementation", () => {
  it("RF-CLM-STD-11: sync and async rotation share the same implementation", async () => {
    const mod = await import("../../../src/clm/debug-rotation.js");
    const rotation = mod as unknown as { rotateDebugLogAt(logPath: string): void };
    expect(typeof rotation.rotateDebugLogAt).toBe("function");
    const debug = await import("../../../src/clm/debug.js");
    const log = path.join(root, "debug.log");
    fs.writeFileSync(log, "x".repeat(1024 * 1024 + 1), "utf8");
    debug.rotateDebugLogSync(log);
    expect(fs.existsSync(log + ".1")).toBe(true);
    fs.writeFileSync(log, "y".repeat(1024 * 1024 + 1), "utf8");
    await debug.rotateDebugLog(log);
    expect(fs.readFileSync(log + ".1", "utf8")).toBe("y".repeat(1024 * 1024 + 1));
  });
});

describe("RF-CLM-STD-12: hook registry contains only used events", () => {
  it("RF-CLM-STD-12: the event list is explicit and drops speculative entries", () => {
    const events = (hooks as unknown as { CLM_HOOK_EVENTS?: readonly string[] }).CLM_HOOK_EVENTS;
    expect(events).toEqual([
      "session_start", "session_end", "turn_end", "before_agent_start",
      "agent_start", "agent_end", "tool_call", "session_before_compact",
    ]);
    const source = fs.readFileSync(
      fileURLToPath(new URL("../../../src/clm/hooks.ts", import.meta.url)),
      "utf8",
    );
    for (const removed of ["resources_discover", "turn_start", "tool_result", "session_compact"]) {
      expect(source).not.toContain(removed);
    }
  });
});

function fileURLToPath(url: URL): string {
  return decodeURIComponent(url.pathname);
}
