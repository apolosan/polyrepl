// RF-ONLYTOOL-ANY-06/07/09/11/12 — pre-flight classification for onlyTool dispatch
// (docs/ONLY_TOOL_MODE_BUILTIN.md §6 P3, predicate CERT-∀ §0).
//
// Design: Dependency Injection (design-patterns MCP, 2026-10-26 — chosen over
// Dynamic Joiner/Windowed Deduplicator, which model streaming data, not dispatch):
// every registry fact is injected, so this module is PURE and unit-testable with
// no backend and no host. Alternatives rejected: static name lists (drift as pi
// adds tools — the plan forbids them, §9) and throwing from the call site (the
// legacy contract RF-1104b..d, amended 2026-10-26).
//
// Contract: return `undefined` → dispatch through pi's nested pipeline; return a
// string → the caller renders it as an IN-ENVELOPE failed turn (never a throw).
// Every message is actionable (names the recovery command) and bounded by
// MAX_DISPATCH_ERROR_CHARS — a 200-tool registry never floods the model context.
import { t } from "../i18n/index.js";

/** RF-ANY-11: no dispatch error ever exceeds this bound. */
export const MAX_DISPATCH_ERROR_CHARS = 500;

/** Max callable names shown in the `unknown tool` message before truncating. */
const MAX_LISTED_NAMES = 10;

export interface DispatchClassification {
  tool: string;
  /** Names of tools the host currently resolves for nested calls (`ctx.tools`). */
  callable: readonly string[];
  /**
   * The host's full registry when it exposes one (`ctx.getAllTools?.()`), used to
   * distinguish "known but inactive" (recovery hint) from "never existed".
   * Optional: not every pi version passes it to the tool context.
   */
  allTools?: ReadonlyArray<{ name: string; sourceInfo?: { source?: string } }>;
  /** Whether `ctx.executeTool` is a function (pi >= 0.99.0). */
  executeToolAvailable: boolean;
}

function familyKey(source: string | undefined): string {
  if (source === "builtin") return "onlyTool.err.inactiveBuiltin";
  if (source === "extension" || source === "sdk") return "onlyTool.err.inactiveExtension";
  return "onlyTool.err.inactiveGeneric";
}

function unknownMessage(tool: string, callable: readonly string[]): string {
  // Shrink the listed head until the whole message fits the bound: names vary in
  // length, so "10 names" and "500 chars" can conflict — the bound always wins,
  // and the `(+N more)` tail always counts the names actually omitted.
  for (let take = Math.min(MAX_LISTED_NAMES, callable.length); take >= 0; take--) {
    const head = callable.slice(0, take).join(", ");
    const omitted = callable.length - take;
    const list = head + (omitted > 0 ? (head ? ` (+${omitted} more)` : `(${omitted} names withheld)`) : "");
    const msg = t("onlyTool.err.unknown", { tool, list });
    if (msg.length <= MAX_DISPATCH_ERROR_CHARS) return msg;
  }
  return t("onlyTool.err.unknownFallback", { tool });
}

/**
 * Classify one `@tool <name>` dispatch. Order matters: self-recursion and host
 * capability are checked against the TARGET-independent facts first (RF-ANY-07/09),
 * then reachability (RF-ANY-12/06/11).
 */
export function classifyOnlyToolDispatch(info: DispatchClassification): string | undefined {
  const { tool, callable, allTools, executeToolAvailable } = info;
  if (tool === "polyrepl") return t("onlyTool.err.self");
  if (!executeToolAvailable) return t("onlyTool.err.version");
  if (callable.length === 0) return t("onlyTool.err.empty");
  if (callable.includes(tool)) return undefined;
  const known = allTools?.find((entry) => entry.name === tool);
  if (known) return t(familyKey(known.sourceInfo?.source), { tool });
  return unknownMessage(tool, callable);
}

// ---------------------------------------------------------------------------
// RF-ONLYTOOL-ANY-19 — the `@doctor` reachability report (plan §6 P7).
// ---------------------------------------------------------------------------

export interface DoctorFacts {
  executeToolAvailable: boolean;
  callable: readonly string[];
  allTools?: ReadonlyArray<{ name: string; sourceInfo?: { source?: string } }>;
}

function familyCount(
  facts: DoctorFacts,
  source: string,
): { active: number; total: number } {
  const all = facts.allTools ?? [];
  const total = all.filter((e) => e.sourceInfo?.source === source).length;
  const callable = new Set(facts.callable);
  const active = all.filter(
    (e) => e.sourceInfo?.source === source && callable.has(e.name),
  ).length;
  return { active, total };
}

/**
 * Session health for onlyTool dispatch: reachability facts plus a verdict.
 * Doctor is READ-ONLY by design — it never executes a target tool (plan §6 P7:
 * mutating tools are reported by reachability only). en-US operational report
 * (localized follow-up tracked in the plan doc).
 */
export function buildDoctorReport(facts: DoctorFacts): string {
  const lines: string[] = ["ONLYTOOL DOCTOR", "flag: on"];
  const failures: string[] = [];
  if (facts.executeToolAvailable) {
    lines.push("nested executor: present (pi >= 0.99.0)");
  } else {
    lines.push("nested executor: MISSING (pi >= 0.99.0 required)");
    failures.push("upgrade pi");
  }
  lines.push(`callable tools: ${facts.callable.length}`);
  if (facts.callable.length === 0) {
    failures.push("activate target families (/polyrepl builtin on, /polyrepl extension on)");
  }
  if (facts.allTools) {
    const builtin = familyCount(facts, "builtin");
    const extension = familyCount(facts, "extension");
    lines.push(
      `families (active/total): builtin ${builtin.active}/${builtin.total}, extension ${extension.active}/${extension.total}`,
    );
    const inactive = builtin.total - builtin.active + (extension.total - extension.active);
    if (inactive > 0 && facts.callable.length > 0) {
      // Informational, not a verdict failure: inactive tools still have the
      // actionable RF-ANY-06 hint on dispatch.
      lines.push(`inactive known tools: ${inactive} (dispatch answers with the activation hint)`);
    }
  } else {
    lines.push("families: (host does not expose getAllTools)");
  }
  lines.push(failures.length === 0 ? "verdict: PASS" : `verdict: FAIL: ${failures.join("; ")}`);
  return lines.join("\n");
}
