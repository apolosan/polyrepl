// RF-1100: the `onlyTool` mode flag (`__polyrepl_only_tool__`).
//
// RED-first (AGENTS.md Restriction 2): this file was written before
// `src/repl/only-tool-flag.ts` existed and failed with a module-resolution error.
//
// The flag lives in the SHARED state file `.agent/polyrepl-state.json`, next to the
// language hint, the learner flag and the UI locale. Every writer merges; the reader
// fails CLOSED to OFF so a corrupt file can never silently ENABLE the mode.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ONLY_TOOL_KEY,
  ONLY_TOOL_STATE_FILE,
  recallOnlyTool,
  rememberOnlyTool,
} from "../../src/repl/only-tool-flag.js";

describe("RF-1100: onlyTool mode flag", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-onlytool-"));
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const statePath = (): string => path.join(root, ".agent", ONLY_TOOL_STATE_FILE);
  const readState = (): Record<string, unknown> =>
    JSON.parse(fs.readFileSync(statePath(), "utf8")) as Record<string, unknown>;

  it("RF-1100a: defaults to SCRIPT mode when the state file does not exist", () => {
    // RF-NARR-REG (§5.5): the shipped profile is `onlyTool off` — the REPL script
    // form is the default action and TOOL-CALL mode is the explicit opt-in.
    expect(recallOnlyTool(root)).toBe(false);
  });

  it("RF-1100b: persists ON and reads it back on the next turn", () => {
    rememberOnlyTool(true, root);
    expect(readState()[ONLY_TOOL_KEY]).toBe(true);
    expect(recallOnlyTool(root)).toBe(true);
  });

  it("RF-1100c: turning the mode OFF persists the boolean false (not a deletion)", () => {
    rememberOnlyTool(true, root);
    rememberOnlyTool(false, root);
    expect(readState()[ONLY_TOOL_KEY]).toBe(false);
    expect(recallOnlyTool(root)).toBe(false);
  });

  it("RF-1100d: preserves sibling keys written by other features", () => {
    fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
    fs.writeFileSync(
      statePath(),
      JSON.stringify({
        __polyrepl_last_used_language__: "python",
        __polyrepl_learning_active__: true,
        __polyrepl_ui_locale__: "pt-br",
      }),
    );
    rememberOnlyTool(true, root);
    const state = readState();
    expect(state.__polyrepl_last_used_language__).toBe("python");
    expect(state.__polyrepl_learning_active__).toBe(true);
    expect(state.__polyrepl_ui_locale__).toBe("pt-br");
    expect(state[ONLY_TOOL_KEY]).toBe(true);
  });

  it("RF-1100e: falls back to the DEFAULT (SCRIPT mode) on a corrupt state file", () => {
    fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
    fs.writeFileSync(statePath(), "{ this is not json");
    expect(recallOnlyTool(root)).toBe(false);
  });

  it("RF-1100f: only an explicit boolean false selects the REPL script mode", () => {
    fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
    fs.writeFileSync(statePath(), JSON.stringify({ [ONLY_TOOL_KEY]: false }));
    expect(recallOnlyTool(root)).toBe(false);
  });

  it("RF-1100i: a non-boolean stored value falls back to the default (SCRIPT mode)", () => {
    fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
    fs.writeFileSync(statePath(), JSON.stringify({ [ONLY_TOOL_KEY]: "off" }));
    expect(recallOnlyTool(root)).toBe(false);
  });

  it("RF-1100g: the write is atomic — the state file parses and no temp file survives", () => {
    rememberOnlyTool(true, root);
    const leftovers = fs
      .readdirSync(path.join(root, ".agent"))
      .filter((f) => f.includes(".tmp"));
    expect(leftovers).toEqual([]);
    expect(() => readState()).not.toThrow();
  });

  it("RF-1100h: the preference is per project root — another root keeps its own mode", () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-onlytool-other-"));
    try {
      // this project opted INTO TOOL mode ...
      rememberOnlyTool(true, root);
      expect(recallOnlyTool(root)).toBe(true);
      // ... while the other project stays on the default (SCRIPT mode).
      expect(recallOnlyTool(other)).toBe(false);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });
});
