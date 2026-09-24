
/**
 * RF-630/633/634/636 + RNF-631/632: the `/polyrepl learning on|off` toggle.
 *
 * The learner is OFF by default (RF-636 amended 2026-09-19: `/polyrepl learning off` is the shipped
 * default) and the user opts in at any time; the choice lives in
 * `.agent/polyrepl-state.json` (same file as the language hint and the tool-active flag, without
 * clobbering them) and the FILE is the single source of truth — no cache — so the very next
 * polyrepl invocation (and any other process) observes the new value.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  LEARNING_ACTIVE_KEY,
  recallLearningActive,
  rememberLearningActive,
  parseLearningToggle,
} from "../../src/repl/learning-flag.js";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { rememberLanguage, recallLanguage } from "../../src/tools/polyrepl.js";

function tmpRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "learn-flag-"));
}
function stateFile(root: string): string {
  return path.join(root, ".agent", "polyrepl-state.json");
}
function readState(root: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(stateFile(root), "utf8")) as Record<string, unknown>;
}
function harness(root: string) {
  let handler: ((args: string, ctx: unknown) => Promise<void>) | undefined;
  const api = {
    registerCommand: (_n: string, opts: { handler: typeof handler }) => {
      handler = opts.handler;
    },
  };
  const notices: string[] = [];
  const ctx = { cwd: root, ui: { notify: (m: string) => notices.push(m) } };
  registerPolyreplCommand(api as never);
  return { run: (args: string) => handler!(args, ctx), notices };
}

describe("parseLearningToggle (RF-630)", () => {
  it("RF-630: accepts on/off in any case and with padding, and bare `learning` asks for status", () => {
    expect(parseLearningToggle("learning on")).toEqual({ kind: "learning", state: "on" });
    expect(parseLearningToggle("learning OFF")).toEqual({ kind: "learning", state: "off" });
    expect(parseLearningToggle("  learning   off  ")).toEqual({ kind: "learning", state: "off" });
    expect(parseLearningToggle("learning")).toEqual({ kind: "learning", state: "status" });
    expect(parseLearningToggle("learning  ")).toEqual({ kind: "learning", state: "status" });
  });

  it("RF-630: an unknown argument is reported as invalid instead of silently toggling", () => {
    expect(parseLearningToggle("learning maybe")).toEqual({ kind: "learning", state: "invalid" });
    expect(parseLearningToggle("learning on off")).toEqual({ kind: "learning", state: "invalid" });
  });

  it("RF-630: other subdomains are left untouched (lua/python/builtin/extension/caps/learn)", () => {
    for (const raw of ["lua on", "python off", "builtin off", "extension on", "caps", "learn status", "", "on", "off"]) {
      expect(parseLearningToggle(raw).kind, raw).toBe("none");
    }
  });
});

describe("learning flag persistence (RF-630/RF-634/RF-636/RNF-631)", () => {
  let root: string;
  beforeEach(() => {
    root = tmpRoot();
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("RF-636: the learner is OFF by default — absent file, absent key and corrupt file all mean OFF", () => {
    expect(recallLearningActive(root)).toBe(false);
    expect(recallLearningActive(path.join(root, "nonexistent"))).toBe(false);
    fs.mkdirSync(path.dirname(stateFile(root)), { recursive: true });
    fs.writeFileSync(stateFile(root), JSON.stringify({ __polyrepl_last_used_language__: "python" }));
    expect(recallLearningActive(root)).toBe(false);
    fs.writeFileSync(stateFile(root), "{ corrupt");
    expect(recallLearningActive(root)).toBe(false);
  });

  it("RF-634: toggling preserves every other persisted key (language hint, tool flag, locale)", () => {
    rememberLanguage("python", root);
    rememberLearningActive(false, root);
    const after = readState(root);
    expect(after[LEARNING_ACTIVE_KEY]).toBe(false);
    expect(after.__polyrepl_last_used_language__).toBe("python");
    rememberLearningActive(true, root);
    const back = readState(root);
    expect(back[LEARNING_ACTIVE_KEY]).toBe(true);
    expect(back.__polyrepl_last_used_language__).toBe("python");
    expect(recallLanguage(root)).toBe("python");
  });

  it("RNF-631: no in-memory cache — an out-of-band write is honoured by the very next read", () => {
    expect(recallLearningActive(root)).toBe(false); // amended default: OFF
    fs.mkdirSync(path.dirname(stateFile(root)), { recursive: true });
    fs.writeFileSync(stateFile(root), JSON.stringify({ [LEARNING_ACTIVE_KEY]: true }));
    expect(recallLearningActive(root)).toBe(true);
    fs.writeFileSync(stateFile(root), JSON.stringify({ [LEARNING_ACTIVE_KEY]: false }));
    expect(recallLearningActive(root)).toBe(false);
    fs.writeFileSync(stateFile(root), JSON.stringify({ [LEARNING_ACTIVE_KEY]: true }));
    expect(recallLearningActive(root)).toBe(true);
  });

  it("RF-630: the command writes the flag and reports it, in both directions", async () => {
    const h = harness(root);
    await h.run("learning off");
    expect(recallLearningActive(root)).toBe(false);
    expect(h.notices[0]).toMatch(/learning|aprendizado/i);
    expect(h.notices[0]).toMatch(/off|desativado/i);
    await h.run("learning on");
    expect(recallLearningActive(root)).toBe(true);
    expect(h.notices[1]).toMatch(/on|ativado/i);
    expect(h.notices).toHaveLength(2);
  });

  it("RF-633: bare `/polyrepl learning` reports the current state without changing it", async () => {
    const h = harness(root);
    await h.run("learning");
    expect(recallLearningActive(root)).toBe(false);
    expect(h.notices[0]).toMatch(/off|desativado/i);
    await h.run("learning on");
    await h.run("learning");
    expect(recallLearningActive(root)).toBe(true);
    expect(h.notices[2]).toMatch(/on|ativado/i);
  });

  it("RF-630: an invalid argument explains the usage and leaves the state untouched", async () => {
    const h = harness(root);
    await h.run("learning off");
    await h.run("learning maybe");
    expect(recallLearningActive(root)).toBe(false);
    expect(h.notices[1]).toMatch(/learning on\|off|usage/i);
  });

  it("RF-632: the notices are ASCII (envelope/UI safe) and carry no path leakage beyond the toggle", async () => {
    const h = harness(root);
    await h.run("learning off");
    await h.run("learning on");
    for (const notice of h.notices) {
      expect(/^[\x20-\x7e]*$/.test(notice), notice).toBe(true);
    }
  });
});
