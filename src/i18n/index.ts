// RF-321/RF-322/RF-323/RF-324/RF-325/RF-326/RF-328/RF-330/RF-335/RF-344/RF-345
// + RNF-08: i18n module — keyed message catalogs (Strategy pattern), per-root
// write-through cache (Memento pattern), locale registry, and the `t()`
// resolver. Persisted in .agent/polyrepl-state.json under the reserved key
// `__polyrepl_ui_locale__`, orthogonal to the REPL language hint and the
// tool-active flag (RF-328).
import * as fs from "node:fs";
import * as path from "node:path";
import { enUs, LOCALES as EN_LOCALES, DEFAULT_LOCALE } from "./catalogs/en-us.js";
import { ptBr } from "./catalogs/pt-br.js";

export type LocaleId = "en-us" | "pt-br";

/** RF-209/RF-328: reserved state key — never clobbered by context registration. */
export const LOCALE_STATE_KEY = "__polyrepl_ui_locale__";

export const CATALOGS: Record<LocaleId, Record<string, string>> = {
  "en-us": enUs,
  "pt-br": ptBr,
};

/** RF-322: locale registry (Registry pattern) — id + native label. */
export const LIST_LOCALES: ReadonlyArray<{ id: LocaleId; label: string }> = EN_LOCALES;

/**
 * Mirror rememberLanguage: per-root in-memory cache, write-through to disk.
 * RF-IO-15.8: an entry is valid only while the state file keeps the stamp
 * (mtime+size) seen when it was cached, so a switch written by another process
 * or under another spelling of the same root reaches every renderer. `pinned`
 * entries (test harness, no disk) never expire.
 */
interface LocaleCacheEntry {
  locale: LocaleId;
  stamp: string;
  pinned: boolean;
}
const liveLocaleByRoot: Map<string, LocaleCacheEntry> = new Map();

function rootKey(projectRoot?: string): string {
  return path.resolve(projectRoot ?? process.cwd());
}

function stateFile(root: string): string {
  return path.join(root, ".agent", "polyrepl-state.json");
}

function stateStamp(root: string): string {
  try {
    const st = fs.statSync(stateFile(root));
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return "absent";
  }
}

/** Test isolation helper — clears the entire cache. */
export function resetLiveLocaleForTests(): void {
  liveLocaleByRoot.clear();
}

/**
 * RNF-08 / test-isolation helper — sets the cache to a specific locale WITHOUT
 * touching disk. Used by the vitest global setup file so every test starts
 * from a known locale (default `en-us`) regardless of the persisted locale
 * in `.agent/polyrepl-state.json` (which the user may have set to pt-br).
 *
 * Tests that explicitly want a non-default locale (e.g. the pt-br branch in
 * polyrepl-menu.test.ts) call `rememberLocale()` in their own setup; the
 * global setup resets + re-sets en-us before each test so the cache is always
 * in a known state at test entry.
 */
export function setLiveLocaleForTests(locale: LocaleId, projectRoot?: string): void {
  const root = rootKey(projectRoot);
  liveLocaleByRoot.set(root, { locale, stamp: stateStamp(root), pinned: true });
}

/** RF-323: case-insensitive locale id resolution; null for unknown ids. */
export function normalizeLocaleId(raw: string | undefined | null): LocaleId | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase();
  if (s === "en-us" || s === "pt-br") return s;
  return null;
}

/**
 * RF-323/RNF-08: read the persisted locale. Cache takes precedence over the
 * file (per-root keying — cache for project A does not satisfy recall for B).
 * Visible warnings on corrupt JSON (RF-188 contract parity with rememberLanguage).
 */
export function recallLocale(projectRoot?: string): LocaleId {
  const root = rootKey(projectRoot);
  const cached = liveLocaleByRoot.get(root);
  if (cached?.pinned) return cached.locale;
  const stamp = stateStamp(root);
  if (cached !== undefined && cached.stamp === stamp) return cached.locale;
  if (stamp === "absent") return cached?.locale ?? DEFAULT_LOCALE;
  try {
    const data = JSON.parse(fs.readFileSync(stateFile(root), "utf8")) as Record<string, unknown>;
    const v = data[LOCALE_STATE_KEY];
    const locale: LocaleId = v === "en-us" || v === "pt-br" ? v : DEFAULT_LOCALE;
    liveLocaleByRoot.set(root, { locale, stamp, pinned: false });
    return locale;
  } catch (e) {
    console.warn("polyrepl: failed to read ui locale", e);
    // A corrupt file never silently resets a known locale to the default.
    return cached?.locale ?? DEFAULT_LOCALE;
  }
}

/**
 * RF-323/RNF-08: persist the UI locale. Writes to `.agent/polyrepl-state.json`
 * preserving sibling keys (language hint, tool-active flag, etc.). Updates the
 * in-memory cache FIRST so callers see the new value even if the disk write
 * throws. Visible warnings on write failure (RF-188 parity).
 */
export function rememberLocale(locale: LocaleId, projectRoot?: string): void {
  const root = rootKey(projectRoot);
  liveLocaleByRoot.set(root, { locale, stamp: stateStamp(root), pinned: false });
  try {
    const dir = path.join(root, ".agent");
    fs.mkdirSync(dir, { recursive: true });
    const statePath = path.join(dir, "polyrepl-state.json");
    let existing: Record<string, unknown> = {};
    if (fs.existsSync(statePath)) {
      try {
        existing = JSON.parse(fs.readFileSync(statePath, "utf8")) as Record<string, unknown>;
      } catch (parseErr) {
        console.warn("polyrepl: polyrepl-state.json is corrupt; preserving what we can", parseErr);
      }
    }
    existing[LOCALE_STATE_KEY] = locale;
    fs.writeFileSync(statePath, JSON.stringify(existing));
    liveLocaleByRoot.set(root, { locale, stamp: stateStamp(root), pinned: false });
  } catch (e) {
    console.warn(`polyrepl: failed to persist ui locale "${locale}"`, e);
  }
}

/** RF-322: list available locales. The returned shape is stable (id + native label). */
export function listLocales(): ReadonlyArray<{ id: LocaleId; label: string }> {
  return LIST_LOCALES;
}

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const v = vars[name];
    return v === undefined ? `{${name}}` : String(v);
  });
}

/**
 * RF-321/RF-324: resolve a message key in the active locale. Fallback chain:
 *   1. explicit `locale` arg (one-shot override, no persistence — RF-184 style)
 *   2. active locale (recallLocale with default root)
 *   3. en-us (the baseline)
 *   4. literal `vars` string when passed (jev D20: mirrors the test double)
 *   5. visible `[key]` marker (never throws, never returns empty — debuggable)
 */
export function t(
  key: string,
  vars?: Record<string, string | number> | string,
  locale?: LocaleId,
): string {
  // jev D20: a plain-string second arg is a literal fallback, returned when
  // the key exists in neither catalog. Record vars keep interpolation.
  const fallback = typeof vars === "string" ? vars : undefined;
  const params = typeof vars === "string" ? undefined : vars;
  const active = locale ?? recallLocale();
  const fromActive = CATALOGS[active]?.[key];
  if (typeof fromActive === "string") return interpolate(fromActive, params);
  const fromEn = CATALOGS["en-us"][key];
  if (typeof fromEn === "string") return interpolate(fromEn, params);
  return fallback ?? `[${key}]`;
}
