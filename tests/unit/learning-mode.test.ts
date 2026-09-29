/**
 * RF-785/RF-788 + RNF-814: the `/polyrepl learning mode knn|xmeans` knob.
 *
 * Default mode is `xmeans` (the shipped pipeline); `knn` opts into the cluster-free
 * cosine k-NN ranker on the Python side. The value lives in `.agent/polyrepl-state.json`
 * (same merge discipline as the language hint / learner flag — sibling keys preserved),
 * the FILE is the single source of truth, and an unknown value is reported as `invalid`
 * instead of being silently applied.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  LEARNING_MODE_KEY,
  parseLearningToggle,
  recallLearningMode,
  rememberLearningMode,
} from "../../src/repl/learning-flag.js";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";

function tmpRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "learn-mode-"));
}
function stateFile(root: string): string {
  return path.join(root, ".agent", "polyrepl-state.json");
}
function writeState(root: string, state: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(stateFile(root)), { recursive: true });
  fs.writeFileSync(stateFile(root), JSON.stringify(state));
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

describe("parseLearningToggle mode (RF-785)", () => {
  it("RF-785: parses `learning mode knn|xmeans` (alias `x-means`, any case)", () => {
    expect(parseLearningToggle("learning mode knn")).toEqual({ kind: "learning", state: "mode", mode: "knn" });
    expect(parseLearningToggle("learning mode xmeans")).toEqual({ kind: "learning", state: "mode", mode: "xmeans" });
    expect(parseLearningToggle("learning mode x-means")).toEqual({ kind: "learning", state: "mode", mode: "xmeans" });
    expect(parseLearningToggle("  learning   MODE   KNN ")).toEqual({ kind: "learning", state: "mode", mode: "knn" });
  });

  it("RF-785: a missing or unknown mode value is invalid — never silently applied", () => {
    expect(parseLearningToggle("learning mode")).toEqual({ kind: "learning", state: "invalid" });
    expect(parseLearningToggle("learning mode dbscan")).toEqual({ kind: "learning", state: "invalid" });
    expect(parseLearningToggle("learning mode knn extra")).toEqual({ kind: "learning", state: "invalid" });
  });

  it("RF-785: other subdomains stay untouched", () => {
    for (const raw of ["lua on", "python off", "builtin off", "extension on", "caps", "", "on"]) {
      expect(parseLearningToggle(raw).kind, raw).toBe("none");
    }
  });
});

describe("mode persistence (RF-785/RNF-814)", () => {
  let root: string;
  beforeEach(() => {
    root = tmpRoot();
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("RF-785: absent key, absent file and corrupt file all resolve to the xmeans default", () => {
    expect(recallLearningMode(root)).toBe("xmeans");
    fs.mkdirSync(path.dirname(stateFile(root)), { recursive: true });
    fs.writeFileSync(stateFile(root), "{broken");
    expect(recallLearningMode(root)).toBe("xmeans");
  });

  it("RF-785: remember -> recall round-trip; legacy `x-means` values normalize to `xmeans`", () => {
    expect(rememberLearningMode("knn", root)).toBe("knn");
    expect(recallLearningMode(root)).toBe("knn");
    writeState(root, { [LEARNING_MODE_KEY]: "x-means" });
    expect(recallLearningMode(root)).toBe("xmeans");
  });

  it("RF-785: writing the mode preserves sibling keys (language hint, learner flag)", () => {
    writeState(root, { __polyrepl_last_used_language__: "python", __polyrepl_learning_active__: true });
    rememberLearningMode("knn", root);
    const state = readState(root);
    expect(state[LEARNING_MODE_KEY]).toBe("knn");
    expect(state.__polyrepl_last_used_language__).toBe("python");
    expect(state.__polyrepl_learning_active__).toBe(true);
  });
});

describe("mode dispatch (RF-788)", () => {
  let root: string;
  beforeEach(() => {
    root = tmpRoot();
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("RF-788: `/polyrepl learning mode knn` persists the knob and acknowledges it", async () => {
    const { run, notices } = harness(root);
    await run("learning mode knn");
    expect(recallLearningMode(root)).toBe("knn");
    expect(notices.join("\n")).toContain("knn");
  });

  it("RF-788: an unknown mode value notifies invalid and leaves the persisted knob untouched", async () => {
    writeState(root, { [LEARNING_MODE_KEY]: "knn" });
    const { run, notices } = harness(root);
    await run("learning mode dbscan");
    expect(recallLearningMode(root)).toBe("knn");
    expect(notices.join("\n").length).toBeGreaterThan(0);
  });
});
