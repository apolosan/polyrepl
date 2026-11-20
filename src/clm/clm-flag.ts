// src/clm/clm-flag.ts
// RF-CLM-MENU: /polyrepl clm on|off|debug|status — feature flag for the Live Context Module.
// Pattern mirrors src/repl/learning-flag.ts (RF-630..RNF-631).
//
// The CLM is ON by default (owner instruction 2026-10); `/polyrepl clm off`
// opts out. The choice lives in `.agent/polyrepl-state.json`, the same file as
// the language hint, the tool-active flag and the learner flag. Writes merge
// sibling keys (RF-634). There is no in-memory cache: the file is the truth and
// a read failure fails OPEN to the documented default (ON).
import * as fs from "node:fs";
import * as path from "node:path";
import { writeStatePatch } from "../repl/state-file.js";

/** Reserved key inside `.agent/polyrepl-state.json`. */
export const CLM_ACTIVE_KEY = "__polyrepl_clm_active__";

/** Same state file as the language hint / tool-active flag / learner flag. */
export const CLM_STATE_FILE = "polyrepl-state.json";

/** The three valid CLM modes. Default ON. */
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
  writeStatePatch(projectRoot, { [CLM_ACTIVE_KEY]: state }, `CLM state "${state}"`);
}

/** Read the raw persisted flag. `undefined` means no valid preference. */
export function readClmFlagRaw(projectRoot?: string, legacyRoot?: string): ClmMode | undefined {
  const roots = [projectRoot ?? process.cwd(), legacyRoot].filter(
    (r, i, all): r is string => typeof r === "string" && all.indexOf(r) === i,
  );
  for (const root of roots) {
    try {
      const p = path.join(root, ".agent", CLM_STATE_FILE);
      if (!fs.existsSync(p)) continue;
      try {
        const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
        const raw = data[CLM_ACTIVE_KEY];
        // RF-CLM-FLAG-ROOT-01: an EMPTY key is not an explicit "off".
        if (raw === "on" || raw === "off" || raw === "debug") return raw;
      } catch (e) {
        // RF-CLM-FLAG-ROOT-01: corruption must stay observable (old behavior).
        console.warn(`polyrepl: ${CLM_STATE_FILE} is corrupt; using the default CLM mode`, e);
      }
    } catch {
      // Unreadable file: fail OPEN to the default.
    }
  }
  return undefined;
}

/** Read the effective flag. Absence is the documented default (ON). */
export function recallClmActive(projectRoot?: string): ClmMode {
  return readClmFlagRaw(projectRoot) ?? "on";
}
