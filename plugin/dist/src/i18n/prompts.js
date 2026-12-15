// src/i18n/prompts.ts
//
// RF-IO-07/RF-IO-08/RF-IO-09/RF-IO-10: locale directive overlay for sub-LLM prompts.
//
// Pattern consultation (design-patterns MCP, 2026-09-01):
//   - Decorator (withLocaleDirective wraps any prompt)
//   - Pure Function (localeDirectiveLine, isLocaleMatch — no I/O when caller
//     passes locale; deterministic; RNF-IO-02)
//
// The choke-point application lives in src/rlm/llm-query.ts::run() so every
// sub-LLM call (reflection, context, situation, reflector, JIT)
// receives the directive transparently.
import { t, recallLocale } from "./index.js";
// ============================================================================
// RF-IO-07 / RF-IO-08: localeDirectiveLine()
// ============================================================================
/**
 * Resolve the locale directive line for the given target locale (or active UI
 * locale when omitted). The directive tells the model to respond in `target`; the
 * directive TEXT itself is rendered in the active UI locale — i.e. a pt-br user
 * sending to an English model sees the Portuguese text saying "respond in
 * American English". The KEY encodes the response language (en/pt) so the
 * directive semantics stay stable across catalogs (RF-IO-07/08 + RNF-IO-06:
 * adding a 3rd locale requires only a new catalog file).
 *
 * Resolution: t("prompt.localeDirective.<en|pt>"). t() uses the active UI
 * locale to pick the catalog, so the rendered text matches the user's UI
 * language while the key encodes the model's response language.
 *
 * Pure: no I/O when the caller passes `locale`. Falls back through t() to
 * en-us then to a visible "[key]" marker if the key is missing — never throws.
 */
export function localeDirectiveLine(locale) {
    const target = locale ?? recallLocale();
    const key = `prompt.localeDirective.${target === "pt-br" ? "pt" : "en"}`;
    // The directive text is resolved from the TARGET locale's catalog — i.e.
    // localeDirectiveLine("en-us") always returns the English directive text,
    // regardless of the user's UI locale. This matches the contract exercised
    // by the RLM choke-point: when an explicit { locale: "en-us" } override is
    // passed, the backend receives the directive in English (or Portuguese
    // for pt-br), so the response semantics are stable across users.
    return t(key, undefined, target);
}
// ============================================================================
// RF-IO-09: withLocaleDirective() Decorator
// ============================================================================
/**
 * Decorator that prepends the locale directive to a prompt.
 *
 * Output shape: `${directive}\n\n${prompt}` — directive on line 1, blank
 * separator on line 2, original prompt starting at byte index
 * `directive.length + 2`. Idempotent: withLocaleDirective(withLocaleDirective(p, l), l)
 * yields the SAME string as withLocaleDirective(p, l), because the original
 * prompt region starts with the directive (already in expected locale).
 *
 * The original prompt is preserved verbatim — no trim, no escape, no printf
 * interpretation, no regex execution. Pass-through for body content.
 */
export function withLocaleDirective(prompt, locale) {
    const directive = localeDirectiveLine(locale);
    // Idempotency guard (RF-IO-09): if the prompt is ALREADY wrapped with this
    // exact directive, return it unchanged. Prevents accidental double-wrapping
    // when callers compose decorators (e.g. withLocaleDirective(withLocaleDirective(p, l), l)).
    if (prompt.startsWith(directive + "\n\n"))
        return prompt;
    return `${directive}\n\n${prompt}`;
}
// ============================================================================
// RF-IO-10: isLocaleMatch() Pure Function (locale heuristic)
// ============================================================================
/**
 * Portuguese-specific diacritics. Single-codepoint NFC form (ã = U+00E3, NOT
 * 'a' + combining tilde U+0303). Case-insensitive.
 */
const PT_DIACRITICS = /[ãõçáéíóúâêîôûà]/i;
/**
 * Portuguese function words. Lower-case, no diacritics required
 * (the diacritics regex handles those separately as a stronger signal).
 */
const PT_STOPWORDS = new Set([
    "que", "não", "nao", "para", "com", "uma", "por", "mais", "como", "mas",
    "foi", "ser", "tem", "este", "esta", "são", "sao", "está", "esta",
    "muito", "também", "tambem", "ação", "acao", "ações", "acoes",
    "executou", "retornou", "resultado", "vazio", "erro", "sintaxe",
    "ferramenta", "polyrepl", "sem", "aos",
    "ou", "se", "já", "ja", "deve", "pode", "sobre", "quando", "onde",
    "não", "nao",
]);
/**
 * English function words. Used to detect English-dominant mixed content.
 * When EN stopwords are abundant AND PT stopwords are scarce, the body is
 * treated as English — even in pt-br mode.
 */
const EN_STOPWORDS = new Set([
    "the", "is", "was", "are", "and", "or", "for", "from", "with",
    "what", "when", "where", "how", "why", "who",
    "this", "that", "these", "those",
    "an", "a", "in", "on", "at", "to", "of",
    "result", "results", "returned", "action", "actions",
    "execution", "executed", "error", "errors", "syntax",
    "empty", "failed", "success", "successfully", "tool", "script",
    "happened", "occurred", "ran",
    "please", "respond", "requested", "language",
]);
/** Minimum body length (chars) below which the heuristic returns true (insufficient evidence). */
const HEURISTIC_MIN_LENGTH = 12;
/** Minimum stopword count to count as a "medium" signal for either locale. */
const STOPWORD_THRESHOLD = 2;
/**
 * Determine whether `body` matches the expected `locale`.
 *
 * Algorithm (deterministic, pure):
 *   1. Empty / short body (< HEURISTIC_MIN_LENGTH) -> match (insufficient evidence).
 *   2. Self-flag guard: body contains the directive for either locale -> match
 *      (the directive is metadata, not content).
 *   3. Count Portuguese signal:
 *      - hasDiacritics (strong)
 *      - ptStopwordCount vs enStopwordCount (medium)
 *   4. Decision matrix:
 *      | signal                          | pt-br | en-us |
 *      |---------------------------------|-------|-------|
 *      | PT diacritics                   | match | mis.  |
 *      | PT stopwords > EN stopwords     | match | mis.  |
 *      | EN stopwords > PT stopwords     | mis.  | match |
 *      | ambiguous (no signal either way)| match | match |
 *
 * RNF-IO-02: no I/O, no time, no randomness — same input bytes always yield
 * the same boolean.
 */
export function isLocaleMatch(body, locale) {
    const expected = locale ?? recallLocale();
    // Step 1: insufficient evidence.
    if (body.length < HEURISTIC_MIN_LENGTH)
        return true;
    // Step 2: self-flag guard — directive text is locale-agnostic metadata.
    if (body.includes(localeDirectiveLine(expected)))
        return true;
    const otherLocale = expected === "pt-br" ? "en-us" : "pt-br";
    if (body.includes(localeDirectiveLine(otherLocale)))
        return true;
    // Step 3: count language signal.
    const hasDiacritics = PT_DIACRITICS.test(body);
    const lower = body.toLowerCase();
    const tokens = lower.split(/[\s\p{P}]+/u).filter(Boolean);
    let ptCount = 0;
    let enCount = 0;
    for (const tok of tokens) {
        if (PT_STOPWORDS.has(tok))
            ptCount++;
        if (EN_STOPWORDS.has(tok))
            enCount++;
    }
    const ptStrong = hasDiacritics;
    const ptMedium = ptCount >= STOPWORD_THRESHOLD && ptCount > enCount;
    const enStrong = enCount >= STOPWORD_THRESHOLD && enCount > ptCount;
    // Step 4: decision matrix.
    if (expected === "pt-br") {
        if (ptStrong)
            return true;
        if (ptMedium)
            return true;
        if (enStrong)
            return false;
        return true; // ambiguous -> match
    }
    // en-us mode
    if (ptStrong)
        return false;
    if (ptMedium)
        return false;
    return true; // no PT signal -> match
}
