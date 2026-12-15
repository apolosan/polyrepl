export type HelperLanguage = "lua" | "python" | "js" | "julia" | "sbcl" | "shell";
/** Every backend that must expose the canonical helper surface, in UI order. */
export declare const CATALOG_LANGUAGES: readonly HelperLanguage[];
export interface HelperEntry {
    name: string;
    pack: string;
    signature: string;
    description: string;
    /**
     * Native symbol per backend. `lua`/`python`/`js` use the pack-qualified
     * runtime name (`fs.read_file`). Julia exposes the same names through the
     * `PolyreplHelpers` module (aliased to `helpers` in Main), SBCL uses dotted
     * symbol names and the shell uses the underscore style of its `*.sh` packs.
     * A missing entry means the backend does not implement the helper.
     */
    impl?: Partial<Record<HelperLanguage, string>>;
    /** RF-HLP-CORE-01: return shape — `tuple` = (value, err), `bool`, or a plain `value`. */
    returns: HelperReturns;
    /** Backends whose shape differs from `returns` (kept for existing callers). */
    returnsIn?: Partial<Record<HelperLanguage, HelperReturns>>;
}
export type HelperReturns = "tuple" | "bool" | "value";
/** Master catalog: every helper must appear here to be considered shipped. */
export declare const HELPER_CATALOG: readonly HelperEntry[];
/** Canonical `pack.name` identifiers (the surface every backend must expose). */
export declare function catalogedHelperNames(): string[];
/** RF-HLP-CORE-01: declared return shape of `pack.name` in `language`. */
export declare function returnsFor(pack: string, name: string, language: HelperLanguage): HelperReturns | undefined;
/** Returns true when a helper is present in the catalog for at least one language. */
export declare function hasHelper(name: string): boolean;
/** Native symbol of `pack.name` in `language`, or undefined when not implemented. */
export declare function nativeSymbol(pack: string, name: string, language: HelperLanguage): string | undefined;
/**
 * RF-HELPER-PARITY-COVERAGE: catalogued helpers missing from one backend.
 * `present` answers whether a canonical `pack.name` resolves in the language;
 * callers get the exact list so a failure message names the offenders.
 */
export declare function helpersMissingFor(_language: HelperLanguage, present: (canonical: string) => boolean): string[];
/** Asserts every helper name is unique (catches typos like `readfile` vs `read_file`). */
export declare function validateCatalogUniqueness(): {
    ok: boolean;
    dups: string[];
};
/**
 * RF-HLP-CARD-01: the spelling the model must TYPE in each REPL. Lua injects the packs as
 * globals (`helpers.fs` is nil there); Python/JS/Julia expose `helpers.<pack>.<fn>`; SBCL and
 * the shell use their own native symbols from the catalog.
 */
export declare function callableSymbol(pack: string, name: string, language: HelperLanguage): string | undefined;
/**
 * RF-HLP-CARD-01..06: compact, verified helper card for ONE backend, generated from the catalog
 * so every advertised name resolves and behaves as declared (proven by the conformance battery).
 */
export declare function helperCard(language: HelperLanguage): string;
/**
 * RF-67: re-arm (true) or disarm (false) the one-shot [HELPERS] section.
 * The pi host calls this on session_start and session_compact; tests call it
 * directly between cases.
 */
export declare function setHelpersSectionVisible(visible: boolean): void;
/**
 * RF-67: consume the gate — true only for the first interaction after arming.
 * The consumer is responsible for actually fetching the catalog; this function
 * only arbitrates WHO renders the section.
 */
export declare function consumeHelpersSection(): boolean;
/** RF-67: test isolation helper — re-arm the gate deterministically. */
export declare function resetHelpersGateForTests(): void;
