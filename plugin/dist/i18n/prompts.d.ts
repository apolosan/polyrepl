import { type LocaleId } from "./index.js";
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
export declare function localeDirectiveLine(locale?: LocaleId): string;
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
export declare function withLocaleDirective(prompt: string, locale?: LocaleId): string;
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
export declare function isLocaleMatch(body: string, locale?: LocaleId): boolean;
