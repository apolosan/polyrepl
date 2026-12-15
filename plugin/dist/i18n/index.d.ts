export type LocaleId = "en-us" | "pt-br";
/** RF-209/RF-328: reserved state key — never clobbered by context registration. */
export declare const LOCALE_STATE_KEY = "__polyrepl_ui_locale__";
export declare const CATALOGS: Record<LocaleId, Record<string, string>>;
/** Test isolation helper — clears the entire cache. */
export declare function resetLiveLocaleForTests(): void;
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
export declare function setLiveLocaleForTests(locale: LocaleId, projectRoot?: string): void;
/** RF-323: case-insensitive locale id resolution; null for unknown ids. */
export declare function normalizeLocaleId(raw: string | undefined | null): LocaleId | null;
/**
 * RF-323/RNF-08: read the persisted locale. Cache takes precedence over the
 * file (per-root keying — cache for project A does not satisfy recall for B).
 * Visible warnings on corrupt JSON (RF-188 contract parity with rememberLanguage).
 */
export declare function recallLocale(projectRoot?: string): LocaleId;
/**
 * RF-323/RNF-08: persist the UI locale. Writes to `.agent/polyrepl-state.json`
 * preserving sibling keys (language hint, tool-active flag, etc.). Updates the
 * in-memory cache FIRST so callers see the new value even if the disk write
 * throws. Visible warnings on write failure (RF-188 parity).
 */
export declare function rememberLocale(locale: LocaleId, projectRoot?: string): void;
/** RF-322: list available locales. The returned shape is stable (id + native label). */
export declare function listLocales(): ReadonlyArray<{
    id: LocaleId;
    label: string;
}>;
/**
 * RF-321/RF-324: resolve a message key in the active locale. Fallback chain:
 *   1. explicit `locale` arg (one-shot override, no persistence — RF-184 style)
 *   2. active locale (recallLocale with default root)
 *   3. en-us (the baseline)
 *   4. literal `vars` string when passed (jev D20: mirrors the test double)
 *   5. visible `[key]` marker (never throws, never returns empty — debuggable)
 */
export declare function t(key: string, vars?: Record<string, string | number> | string, locale?: LocaleId): string;
