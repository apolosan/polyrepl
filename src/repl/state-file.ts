// src/repl/state-file.ts
//
// RF-SF-07 / RF-634 / RF-polyrepl-state-preserve-siblings: the shared state-file seam.
//
// `.agent/polyrepl-state.json` is a Memento store owned by SEVERAL writers at once
// (language hint, UI locale, tool-active flag, learner flag, learner knobs, reflection
// switch, strict-follow switches). Copying the read/validate/write dance into each
// module made three near-identical copies drift: one threw on a `null` body, one
// silently dropped its value when the file held a JSON array, and neither preserved
// the sibling keys. This module is the single seam:
//
//   readStateFile(root)            -> { state, status: "ok" | "missing" | "corrupt" }
//   writeStatePatch(root, patch)   -> merge + atomic write; NEVER throws
//
// Discipline encoded here (and therefore shared by every writer):
//   * only a JSON OBJECT is state — an array, a scalar or `null` is CORRUPT;
//   * corruption is VISIBLE (console.warn) and fails SAFE to an empty state instead
//     of throwing or silently discarding the write;
//   * a write merges into the fresh on-disk state, so sibling keys survive;
//   * the write is atomic (temp file + rename, owner-only mode) and its failure is
//     reported, never swallowed.
import * as fs from "node:fs";
import * as path from "node:path";

/** Reserved file name inside `.agent/` shared by every state writer. */
const SHARED_STATE_FILE = "polyrepl-state.json";

export type StateFileStatus = "ok" | "missing" | "corrupt";

export interface StateFileRead {
  /** The persisted object, or `{}` when the file is missing or corrupt. */
  state: Record<string, unknown>;
  /** `corrupt` covers unparsable JSON AND valid JSON that is not an object (`[]`, `null`, `"x"`, `42`). */
  status: StateFileStatus;
}

function stateFilePath(root: string): string {
  return path.join(root, ".agent", SHARED_STATE_FILE);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeShape(value: unknown): string {
  if (Array.isArray(value)) return "an array";
  if (value === null) return "null";
  return `a ${typeof value}`;
}

/** RF-ASYNC-01: persisted async-mode intent; absent/invalid means OFF. Lives here so the language
 * switch can clear it without pulling the job lane into the static graph (RF-WASM-01). */
export const ASYNC_MODE_KEY = "__polyrepl_async__";

/** Read the shared state object. Corruption is reported and degrades to `{}`. */
export function readStateFile(projectRoot?: string): StateFileRead {
  const root = projectRoot ?? process.cwd();
  const p = stateFilePath(root);
  if (!fs.existsSync(p)) return { state: {}, status: "missing" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(p, "utf8"));
  } catch (parseErr) {
    // RF-188: surface parse errors so a corrupt state file is visible.
    console.warn(`polyrepl: ${SHARED_STATE_FILE} is corrupt; starting fresh`, parseErr);
    return { state: {}, status: "corrupt" };
  }
  if (!isPlainObject(parsed)) {
    // A hand-edited `[]`/`null` body parses fine but carries no state; treating it as a
    // Record would let a writer throw or drop its own value, so it fails SAFE instead.
    console.warn(
      `polyrepl: ${SHARED_STATE_FILE} does not hold a JSON object (found ${describeShape(parsed)}); starting fresh`,
    );
    return { state: {}, status: "corrupt" };
  }
  return { state: parsed, status: "ok" };
}

/**
 * Merge `patch` into the shared state file, preserving every sibling key.
 *
 * Contract (RF-SF-07): this NEVER throws. A corrupt body still receives the patch
 * (the write is visible and the new value is persisted), and an I/O failure is
 * reported through `console.warn` instead of breaking the caller's turn.
 */
export function writeStatePatch(
  projectRoot: string | undefined,
  patch: Record<string, unknown>,
  label: string,
): void {
  const root = projectRoot ?? process.cwd();
  const dir = path.join(root, ".agent");
  const p = stateFilePath(root);
  try {
    fs.mkdirSync(dir, { recursive: true });
    const merged = { ...readStateFile(root).state, ...patch };
    const tmp = `${p}.${process.pid}.tmp`;
    // Compact: the legacy byte shape every writer produced before the seam (RF-188.node pins it).
    fs.writeFileSync(tmp, JSON.stringify(merged), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, p);
  } catch (e) {
    // RF-188: persistence errors MUST be visible (no silent swallow).
    console.warn(`polyrepl: failed to persist ${label}`, e);
  }
}

/** RF-ASYNC-MENU: async-mode flag reader kept here so menus read it without loading the job runtime. */
export function recallAsyncMode(projectRoot?: string): boolean {
  try {
    return readStateFile(projectRoot).state[ASYNC_MODE_KEY] === true;
  } catch {
    return false;
  }
}
