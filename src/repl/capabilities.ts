/**
 * RF-500/501/506/520/521 + RNF-520 — capability-surface rules (R1 of the v2 plan).
 *
 * Pure functions only: no REPL, no filesystem, no i18n catalogs. The payload is deliberately
 * ASCII/English so the byte budget holds identically in en-US and pt-BR (P-03/P-04), and it is
 * rendered INSIDE the existing `[HELPERS]` section so the canonical six-label order (RF-06)
 * stays untouched.
 */
export const CAPS_INDEX_MAX_BYTES = 420;

/** Fleet snapshot used when the live registry is not available yet (kept in sync by tests). */
export const KNOWN_PACKS: string[] = [
  "ast_engine", "crypto", "data", "dates", "df", "duck", "feeds", "fs", "json", "jev", "lcg", "learn", "libhub",
  "libs", "llm", "log", "mcp", "minify", "path", "pdf", "pi", "psutil", "resource_limit", "retry", "schedule",
  "sh", "shell", "skills", "state", "stats", "text", "time", "traceback_format", "validate", "webextract",
];

/** Task → capability mapping (H9/H14): the wording agents actually use, not the pack names. */
const TASK_MAP: ReadonlyArray<readonly [string, string]> = [
  ["shell", "helpers.sh"],
  ["files", "helpers.fs"],
  ["tables", "helpers.df/duck"],
  ["http", "helpers.webextract"],
  ["pdf", "helpers.pdf"],
  ["retry", "helpers.retry"],
  ["dates", "helpers.dates"],
];

/** Flagship functions, only appended when the byte budget allows (best effort). */
const FLAGSHIP = ["fs.read_file", "fs.write_file", "sh.run", "mcp.call", "state.get", "text.peek"];

const VERBS = new Set([
  "read", "write", "run", "fetch", "get", "post", "load", "dump", "parse", "list", "search",
  "exists", "mkdir", "remove", "install", "train", "cluster", "encode", "decode", "peek",
  "call", "set", "aggregate", "count", "scan", "extract", "validate",
]);

export interface CapsIndexInput {
  /** Pack names as reported by the live registry (never hardcoded by callers). */
  packs: string[];
  /** Kept for parity checks; the payload is intentionally locale-invariant. */
  locale?: string;
}

export interface CapabilityRecord {
  packs: string[];
  libs: string[];
  verbs: string[];
}

/** Packs carried by a bulk catalog body (`## <pack>` section headers). */
export function packsFromCatalog(bulkCatalog: string): string[] {
  const out: string[] = [];
  for (const m of bulkCatalog.matchAll(/^##\s+([a-z_]+)\s*$/gm)) if (m[1]) out.push(m[1]);
  return out;
}

/**
 * Builds the compact always-on index. Assembly order is by leverage (tasks → libhub → flagship →
 * packs) so that when the budget bites, the highest-value lines survive and the pack list is
 * trimmed last — and never beyond CAPS_INDEX_MAX_BYTES.
 */
export function buildCapabilityIndex(input: CapsIndexInput): string {
  const packs = [...new Set(input.packs)].sort();
  const tasks = TASK_MAP.map(([k, v]) => `${k}\u2192${v}`).join(" ");
  const libhub = "libhub: import libhub \u00b7 helpers.search('<intent>')";
  const flagship = `flagship: ${FLAGSHIP.join(" ")}`;
  const packLine = packs.join(" ");

  const lines: string[] = [tasks];
  const push = (s: string) => {
    const next = [...lines, s].join("\n");
    if (Buffer.byteLength(next, "utf8") <= CAPS_INDEX_MAX_BYTES) {
      lines.push(s);
      return true;
    }
    return false;
  };
  push(libhub);
  // Packs are mandatory (RF-500) and therefore pushed BEFORE the optional flagship line.
  const packsOk = push(packLine);
  push(flagship);
  if (!packsOk) {
    const budget = CAPS_INDEX_MAX_BYTES - Buffer.byteLength(lines.join("\n") + "\n", "utf8");
    let acc = "";
    for (const p of packs) {
      const candidate = acc.length === 0 ? p : `${acc} ${p}`;
      if (Buffer.byteLength(candidate, "utf8") > budget) break;
      acc = candidate;
    }
    if (acc.length > 0) lines.push(acc);
  }
  return lines.join("\n");
}

/**
 * I.1 (Plan §6 Passo 3.2): one `prompt_aware` entry of the `[HELPERS]` envelope.
 * `score` is rank-derived (1/rank) so the ordering is explainable by code alone.
 */
export interface PromptAwareEntry {
  pack: string;
  score: number;
  reason: string;
}

/** How many prompt-aware packs the envelope advertises (Plan §6 Passo 3.2). */
export const PROMPT_AWARE_MAX = 3;

/** The planner returns `pack.function` names; the envelope advertises packs. */
export function packOf(helperName: string): string {
  const name = String(helperName ?? "").trim();
  const dot = name.indexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

/**
 * Convert the I.1 planner's ordered steps into envelope entries (pure).
 * Several steps may live in the same pack: the best rank wins and the earlier
 * reason is kept, so the envelope never repeats a pack.
 */
export function promptAwareFromPlan(
  steps: ReadonlyArray<{ name?: string; why?: string }>,
  max: number = PROMPT_AWARE_MAX,
): PromptAwareEntry[] {
  const seen = new Map<string, PromptAwareEntry>();
  steps.forEach((step, index) => {
    const pack = packOf(step?.name ?? "");
    if (!pack || seen.has(pack)) return;
    seen.set(pack, {
      pack,
      score: Math.round((1 / (index + 1)) * 100) / 100,
      reason: String(step?.why ?? "").replace(/\s+/g, " ").trim().slice(0, 120),
    });
  });
  return [...seen.values()].slice(0, Math.max(0, max));
}

/**
 * Render the `prompt_aware` sub-block (Plan §6 Passo 3.2). Returns "" when there
 * is nothing to advertise, so callers can append it unconditionally.
 */
export function formatPromptAware(entries: readonly PromptAwareEntry[]): string {
  if (!entries || entries.length === 0) return "";
  const lines = ["prompt_aware:"];
  for (const entry of entries) {
    const score = Number.isFinite(entry.score) ? entry.score.toFixed(2) : "0.00";
    const reason = entry.reason.replace(/"/g, "'");
    lines.push(`  - {pack: "${entry.pack}", score: ${score}, reason: "${reason}"}`);
  }
  return lines.join("\n");
}

export interface ResolveOptions {
  mode: "bulk" | "index";
  packs: string[];
  locale?: string;
  /**
   * I.1 (Passo 3.2): planner output to advertise. Rendered ONLY in `index` mode
   * and only when `POLYREPL_JEV_PLANNER=1` — the `bulk` payload stays
   * byte-identical because RF-501 defines it as the kill switch.
   */
  promptAware?: readonly PromptAwareEntry[];
}

/**
 * RF-501: resolves what the `[HELPERS]` section carries. `bulk` is a byte-identical kill switch;
 * `index` replaces the 15 KB catalog with the compact index (never both).
 */
export function resolveHelpersPayload(bulkCatalog: string, opts: ResolveOptions): string {
  if (opts.mode === "bulk") return bulkCatalog;
  const packs = opts.packs.length > 0 ? opts.packs : packsFromCatalog(bulkCatalog);
  const index = buildCapabilityIndex({ packs, ...(opts.locale ? { locale: opts.locale } : {}) });
  return index + promptAwareSection(opts.promptAware);
}

/**
 * I.1 (Plan §6 Passo 3.2): the additive `prompt_aware` sub-block. Returns "" when
 * the planner is disabled or produced nothing, which keeps the envelope
 * byte-identical for every existing caller (backwards-compat requirement).
 */
export function promptAwareSection(
  entries: readonly PromptAwareEntry[] | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (env.POLYREPL_JEV_PLANNER !== "1") return "";
  const block = formatPromptAware(entries ?? []);
  return block ? `\n${block}` : "";
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i]![j] = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + cost);
    }
  }
  return dp[a.length]![b.length]!;
}

function closest(needle: string, options: string[]): string | undefined {
  let best: string | undefined;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const opt of options) {
    const d = editDistance(needle, opt);
    const score = opt.startsWith(needle) || needle.startsWith(opt) ? d - 1 : d;
    if (score < bestScore) {
      bestScore = score;
      best = opt;
    }
  }
  return bestScore <= 3 ? best : undefined;
}

/**
 * RF-506: one-line, error-time affordance. Returns `null` for anything that is not a helper
 * namespace error — noise is a failure mode of its own.
 */
export function suggestHelperForError(output: string, registry: string[]): string | null {
  if (!output) return null;
  const packsFromRegistry = [...new Set(registry.map((n) => n.split(".")[0] ?? ""))].filter(Boolean);

  const missingPack = /helpers has no pack '([^']+)'/.exec(output);
  if (missingPack?.[1]) {
    const listed = /available:\s*([a-z_,\s]+)/.exec(output)?.[1];
    const pool = listed ? listed.split(",").map((s) => s.trim()).filter(Boolean) : packsFromRegistry;
    const pack = closest(missingPack[1], pool.length > 0 ? pool : packsFromRegistry);
    if (!pack) return null;
    const fn = registry.find((n) => n.startsWith(`${pack}.`));
    return `suggested: helpers.${fn ?? `${pack}.<fn>`} (fix the pack name; helpers.search('<intent>') lists options)`;
  }

  const missingAttr = /helpers\.([a-z_]+)'? has no attribute '([^']+)'|module 'helpers\.([a-z_]+)' has no attribute '([^']+)'/.exec(
    output,
  );
  if (missingAttr) {
    const pack = missingAttr[1] ?? missingAttr[3] ?? "";
    const attr = missingAttr[2] ?? missingAttr[4] ?? "";
    const siblings = registry.filter((n) => n.startsWith(`${pack}.`));
    const pick = closest(attr, siblings.map((n) => n.split(".")[1] ?? "")) ?? siblings[0]?.split(".")[1];
    if (!pick) return null;
    return `suggested: helpers.${pack}.${pick} (available in this pack; helpers.search('${attr}') lists more)`;
  }

  return null;
}

/** RF-520: capability fingerprint of a script — what was used, not what was meant. */
export function extractCapabilities(code: string): CapabilityRecord {
  const packs = [...new Set([...code.matchAll(/\bhelpers\.([a-z_]+)\s*\./g)].map((m) => m[1]!))].sort();
  const libs = [
    ...new Set(
      [...code.matchAll(/^\s*(?:import|from)\s+([A-Za-z_][\w.]*)/gm)].map((m) => (m[1] ?? "").split(".")[0]!),
    ),
  ].sort();
  const verbs = [
    ...new Set(
      [...code.matchAll(/\.([a-z_][a-z0-9_]*)\s*\(/g)]
        .map((m) => (m[1] ?? "").split("_")[0]!)
        .filter((v) => VERBS.has(v)),
    ),
  ].sort();
  return { packs, libs, verbs };
}

/** RF-521: the §3.4 capability taxonomy, kept identical to the audit that produced the plan. */
export function capabilityClass(code: string): string[] {
  const out: string[] = [];
  if (/\.write_text\(|\.write_bytes\(|open\([^)]*,\s*['"]w|shutil\.|os\.remove|mkdir/.test(code)) out.push("file_write");
  if (/\bsubprocess\b|os\.system|Popen/.test(code)) out.push("shell");
  if (/requests\.|urlopen|httpx\.|urllib/.test(code)) out.push("http");
  if (/json\.loads|json\.load|csv\.|read_csv|yaml\./.test(code)) out.push("structured_parse");
  return out;
}

/** RF-510: `/polyrepl caps` and `/polyrepl learn <sub>` routing — pure, total, no side effects. */
export type CapabilitySubcommand =
  | { kind: "caps"; json: boolean }
  | { kind: "learn"; sub: string; arg?: string }
  | { kind: "unknown" };

const LEARN_ACTIONS = new Set(["status", "scan", "skills", "config", "purge", "promote"]);

export function parseCapabilitySubcommand(raw: string): CapabilitySubcommand {
  const parts = (raw ?? "").trim().split(/\s+/).filter((p) => p.length > 0);
  const head = (parts[0] ?? "").toLowerCase();
  if (head === "caps") return { kind: "caps", json: parts.includes("--json") };
  if (head === "learn") {
    const sub = (parts[1] ?? "").toLowerCase();
    if (!LEARN_ACTIONS.has(sub)) return { kind: "unknown" };
    const arg = parts[2];
    return arg !== undefined ? { kind: "learn", sub, arg } : { kind: "learn", sub };
  }
  return { kind: "unknown" };
}
