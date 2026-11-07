// Test helper: pin a project to the REPL SCRIPT mode.
//
// The consolidated `polyrepl` tool executes a SCRIPT on the active backend (the
// TOOL-CALL mode was removed). The helper still ENSURES the shared state file
// exists — the sibling keys (language hint, learner flag, UI locale) live there
// and the Memento writers merge into it — and it never clobbers a sibling key
// such as the language hint. It stays hermetic (the state lives in the test's
// own tmp dir).
import * as fs from "node:fs";
import * as path from "node:path";

const STATE_FILE = "polyrepl-state.json";

/** Ensure the shared polyrepl state file exists for `root` (sibling keys preserved). */
export function useReplScriptMode(root: string): void {
  const dir = path.join(root, ".agent");
  const target = path.join(dir, STATE_FILE);
  let existing: Record<string, unknown> = {};
  try {
    if (fs.existsSync(target)) {
      const parsed = JSON.parse(fs.readFileSync(target, "utf8")) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        existing = parsed as Record<string, unknown>;
      }
    }
  } catch {
    /* a corrupt state file is replaced by an explicit, empty state */
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(target, JSON.stringify(existing));
}
