// Test helper: opt a project into the legacy REPL SCRIPT mode.
//
// TOOL-CALL MODE IS THE DEFAULT (user instruction, 2026-10-24): the consolidated
// `polyrepl` tool's default action is a tool call, so a test that exercises the REPL
// script path must say so explicitly. The helper MERGES the opt-out into the shared
// state file — it never clobbers a sibling key such as the language hint — and stays
// hermetic (the preference lives in the test's own tmp dir).
import * as fs from "node:fs";
import * as path from "node:path";
import { ONLY_TOOL_KEY, ONLY_TOOL_STATE_FILE } from "../../src/repl/only-tool-flag.js";

/** Select the legacy REPL script mode for `root` (the tool's default is TOOL mode). */
export function useReplScriptMode(root: string): void {
  const dir = path.join(root, ".agent");
  const target = path.join(dir, ONLY_TOOL_STATE_FILE);
  let existing: Record<string, unknown> = {};
  try {
    if (fs.existsSync(target)) {
      const parsed = JSON.parse(fs.readFileSync(target, "utf8")) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        existing = parsed as Record<string, unknown>;
      }
    }
  } catch {
    /* a corrupt state file is replaced by the explicit preference */
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(target, JSON.stringify({ ...existing, [ONLY_TOOL_KEY]: false }));
}
