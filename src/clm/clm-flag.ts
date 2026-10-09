// src/clm/clm-flag.ts
// RF-CLM-MENU: /polyrepl clm on|off|debug|status — feature flag for the Live Context Module.
// Pattern mirrors src/repl/learning-flag.ts (RF-630..RNF-631).
//
// D5: the CLM is OFF by default. Users opt in with `/polyrepl clm on`.
// The choice persists in `.agent/polyrepl-state.json` — the SAME file that
// holds the language hint, the tool-active flag, and the learner flag. Every
// write merges sibling keys (RF-634), so toggling never clobbers.
//
// There is deliberately NO in-memory cache: the file is the single source of
// truth, which makes the toggle take effect on the very next polyrepl
// invocation, in this process and in any other. A read failure fails CLOSED
// to the documented default (OFF) so a corrupted state file can never silently
// ENABLE the CLM (D5).
import * as fs from "node:fs";
import * as path from "node:path";

/** Reserved key inside `.agent/polyrepl-state.json`. */
export const CLM_ACTIVE_KEY = "__polyrepl_clm_active__";

/** Same state file as the language hint / tool-active flag / learner flag. */
export const CLM_STATE_FILE = "polyrepl-state.json";

/** The three valid CLM modes. Default OFF. */
export const CLM_MODES = ["off", "on", "debug"] as const;
export type ClmMode = (typeof CLM_MODES)[number];

/** Parse result for /polyrepl clm <verb>. */
export type ClmToggle =
  | { kind: "clm"; state: "on" | "off" | "debug" | "status" | "invalid" }
  | { kind: "none" };

const PT_BR_SYNONYMS: Record<string, ClmMode> = {
  ligar: "on",
  desligar: "off",
  ativar: "on",
  desativar: "off",
};

/**
 * Pure router for the `clm` subdomain. Returns kind='clm' for any string starting
 * with 'clm' (case-insensitive) + valid verb; kind='none' otherwise (preserves
 * all other subdomains like lua/python/learning/...).
 */
export function parseClmToggle(raw: string | undefined): ClmToggle {
  const tokens = (raw ?? "").trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens[0]?.toLowerCase() !== "clm") {
    return { kind: "none" };
  }
  if (tokens.length === 1) return { kind: "clm", state: "status" };
  const verb = tokens[1]?.toLowerCase();
  if (verb === "on" || verb === "off" || verb === "debug") {
    return { kind: "clm", state: verb };
  }
  // pt-br synonyms (passes the same persistence layer unchanged)
  if (verb && PT_BR_SYNONYMS[verb]) {
    return { kind: "clm", state: PT_BR_SYNONYMS[verb] };
  }
  return { kind: "clm", state: "invalid" };
}

/**
 * Persist the flag, preserving every other key (RF-634). Errors visible.
 * Uses atomic write (tmp + rename) to avoid corrupting the state file on crash.
 */
export function rememberClmActive(state: ClmMode, projectRoot?: string): void {
  try {
    const root = projectRoot ?? process.cwd();
    const dir = path.join(root, ".agent");
    fs.mkdirSync(dir, { recursive: true });
    const statePath = path.join(dir, CLM_STATE_FILE);
    let existing: Record<string, unknown> = {};
    if (fs.existsSync(statePath)) {
      try {
        existing = JSON.parse(fs.readFileSync(statePath, "utf8")) as Record<string, unknown>;
      } catch (parseErr) {
        console.warn("polyrepl: polyrepl-state.json is corrupt; rewriting CLM-only", parseErr);
      }
    }
    existing[CLM_ACTIVE_KEY] = state;
    const tmp = `${statePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(existing));
    fs.renameSync(tmp, statePath);
  } catch (e) {
    console.warn(`polyrepl: failed to persist CLM state "${state}"`, e);
  }
}

/**
 * Read the flag. Defaults to OFF when the file is missing, unreadable, the key
 * is absent, or the value is not one of the valid CLM_MODES — defaults to ON
 * (user instruction 2026-10; supersedes D5 'off by default').
 */
export function recallClmActive(projectRoot?: string): ClmMode {
  try {
    const root = projectRoot ?? process.cwd();
    const p = path.join(root, ".agent", CLM_STATE_FILE);
    if (!fs.existsSync(p)) return "on";
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    const raw = data[CLM_ACTIVE_KEY];
    if (raw === "on" || raw === "off" || raw === "debug") return raw;
    return "off";
  } catch (e) {
    console.warn("polyrepl: failed to read CLM state", e);
    return "on";   // user instruction 2026-10: fail-OPEN (was off pre-2026-10)
  }
}
