// tests/unit/default-profile.test.ts
//
// RF-NARR-REG (§5.5 of docs/REGRESSION_FIX.md): the shipped default configuration
// profile of a fresh project.
//
//   polyrepl on · builtin off · extension on · learning on · learning mode knn
//   reflection on · onlyTool off · js on · typesafeai off
//
// Scope: the ABSENT state only (no .agent/polyrepl-state.json, or a file without
// the keys). An explicit persisted value always wins — the profile is a DEFAULT,
// not a reset (T19).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  LEARNING_ACTIVE_KEY,
  LEARNING_MODE_KEY,
  recallLearningActive,
  recallLearningMode,
} from "../../src/repl/learning-flag.js";
import { ONLY_TOOL_KEY, recallOnlyTool } from "../../src/repl/only-tool-flag.js";
import { DEFAULT_REPL } from "../../src/tools/repl-toggle.js";
import { recallReflectionActive } from "../../src/repl/reflection-flag.js";
import { applyToolActivationGuard } from "../../src/tools/builtin-toggle.js";

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-profile-"));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("RF-NARR-REG §5.5: the shipped default profile", () => {
  it("RF-NARR-REG-T14: a fresh project starts with the unsupervised learner ON", () => {
    expect(recallLearningActive(tmpDir)).toBe(true);
    expect(recallLearningActive(path.join(tmpDir, "nonexistent"))).toBe(true);
  });

  it("RF-NARR-REG-T15: a fresh project starts with the knn ranker", () => {
    expect(recallLearningMode(tmpDir)).toBe("knn");
  });

  it("RF-NARR-REG-T16: a fresh project starts in SCRIPT mode (onlyTool off)", () => {
    expect(recallOnlyTool(tmpDir)).toBe(false);
  });

  it("RF-NARR-REG-T17: the default backend is js", () => {
    expect(DEFAULT_REPL).toBe("js");
  });

  it("RF-NARR-REG-T18: the tool families ship as builtin OFF / extension ON", () => {
    const active = ["read", "bash", "polyrepl", "some-extension"];
    const api = {
      getActiveTools: () => [...active],
      getAllTools: () => [
        { name: "read", sourceInfo: { source: "builtin" } },
        { name: "bash", sourceInfo: { source: "builtin" } },
        { name: "polyrepl", sourceInfo: { source: "extension" } },
        { name: "some-extension", sourceInfo: { source: "extension" } },
      ],
      setActiveTools: (names: string[]) => {
        active.splice(0, active.length, ...names);
      },
    };
    // The session-start path (ignoreBuiltinOptIn) is the shipped default:
    // builtins are forced OFF and the extension family stays active.
    applyToolActivationGuard(api as never, tmpDir, { ignoreBuiltinOptIn: true });
    expect(active).not.toContain("read");
    expect(active).not.toContain("bash");
    expect(active).toContain("some-extension");
    expect(active).toContain("polyrepl");
  });

  it("RF-NARR-REG-T19: an explicit persisted value is never clobbered by the defaults", () => {
    const dir = path.join(tmpDir, ".agent");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "polyrepl-state.json"),
      JSON.stringify({ [LEARNING_ACTIVE_KEY]: false, [LEARNING_MODE_KEY]: "xmeans", [ONLY_TOOL_KEY]: true }),
    );
    expect(recallLearningActive(tmpDir)).toBe(false);
    expect(recallLearningMode(tmpDir)).toBe("xmeans");
    expect(recallOnlyTool(tmpDir)).toBe(true);
  });

  it("RF-NARR-REG-T20: the reflection ships ON", () => {
    expect(recallReflectionActive(tmpDir)).toBe(true);
  });
});
