// RF-ONLYTOOL-ANY-24 / RF-ONLYTOOL-ANY-25 / RF-ONLYTOOL-ANY-26 — pure, bounded
// builder for the model-facing list of dispatchable tools in onlyTool mode.
// (docs/ONLY_TOOL_MODE_BUILTIN.md §6 P3; JEV ruling, pane wM:p1B: the list comes
// from the host-provided `registered` set only — never a hand-maintained list —
// bounded to 20 names / 600 chars; every declared tool except polyrepl is hidden
// from the model via prepareLoadout.hiddenDeclarations.)
//
// Live-probe evidence (pi 1.5.0): the tool context has no registry
// (`ctx.getAllTools` is absent), so the dispatchable set must be injected by the
// host; this module stays pure (no fs, no process) and dependency-free so the
// bounding rules are unit-testable without a host.
import type { ToolFamily } from "./only-tool-activation.js";

export const MAX_LISTED_TOOLS = 20;
export const MAX_LIST_DELTA_CHARS = 600;

export interface ToolSummary {
  name: string;
  family: ToolFamily;
  required: string[];
}

interface Entry {
  name: string;
  family: ToolFamily;
  required: string[];
}

function requiredArgs(parameters: unknown): string[] {
  if (!parameters || typeof parameters !== "object") return [];
  const req = (parameters as { required?: unknown }).required;
  if (!Array.isArray(req)) return [];
  return req.filter((x): x is string => typeof x === "string");
}

const FAMILY_ORDER: readonly ToolFamily[] = ["builtin", "extension", "generic"];

/**
 * Build the bounded, family-tagged list of dispatchable tools for the model-facing
 * description. Source of truth: the host-provided `registered` set.
 *
 * Order: fixed family order (builtin, extension, generic); built-ins in full,
 * then the first names of the other families; hard cap `maxNames` (default
 * MAX_LISTED_TOOLS); the rendered delta is capped at MAX_LIST_DELTA_CHARS (drop
 * trailing entries when the cap would be exceeded). `required` = the schema's
 * required argument names (strings only).
 *
 * Returns `{ lines, omitted }` where `omitted` counts the names NOT shown across
 * all families. When names were omitted, the last line is `+N more — @doctor`.
 */
export function summarizeTools(opts: {
  registered: ReadonlyArray<{ name: string; parameters?: unknown }>;
  familyOf: (name: string) => ToolFamily | undefined;
  maxNames?: number;
}): { lines: string[]; omitted: number } {
  const maxNames = opts.maxNames ?? MAX_LISTED_TOOLS;

  // Partition registered entries into families, preserving registration order
  // within each family. Entries whose family is unknown are skipped.
  const groups: Record<ToolFamily, Entry[]> = {
    builtin: [],
    extension: [],
    generic: [],
  };
  for (const t of opts.registered) {
    const family = opts.familyOf(t.name);
    if (family === undefined) continue;
    groups[family].push({ name: t.name, family, required: requiredArgs(t.parameters) });
  }

  // Priority order: all built-ins, then extensions, then generics.
  const priority: Entry[] = [
    ...groups.builtin,
    ...groups.extension,
    ...groups.generic,
  ];

  const total = priority.length;

  // Name cap: take the first `maxNames` entries in priority order.
  let shown: Entry[] = maxNames > 0 ? priority.slice(0, maxNames) : [];

  const render = (shownSet: Set<Entry>, omitted: number): string[] => {
    const lines: string[] = [];
    for (const fam of FAMILY_ORDER) {
      const members = groups[fam].filter((e) => shownSet.has(e));
      if (members.length === 0) continue;
      const parts = members.map((e) => `${e.name}(${e.required.join(", ")})`);
      lines.push(`${fam}: ${parts.join(", ")}`);
    }
    if (omitted > 0) lines.push(`+${omitted} more — @doctor`);
    return lines;
  };

  // Char cap: drop trailing (lowest-priority) entries until the rendered delta
  // fits MAX_LIST_DELTA_CHARS.
  while (shown.length > 0) {
    const omitted = total - shown.length;
    const shownSet = new Set(shown);
    const lines = render(shownSet, omitted);
    if (lines.join("\n").length <= MAX_LIST_DELTA_CHARS) break;
    shown = shown.slice(0, -1);
  }

  const omitted = total - shown.length;
  const shownSet = new Set(shown);
  const lines = render(shownSet, omitted);
  return { lines, omitted };
}