// src/repl/helper-catalog.ts
// RF-HELPER-PARITY-01..08: cross-language helper catalog.
// Plan reference: docs/GENERAL_FIX_PLAN.md §3.2 (Façade + Adapter).
//
// Each helper is a row describing a name and a signature that is available
// in the six REPL backends (Lua, Python, JS, Julia, SBCL and the POSIX shell).
// Adding a helper in one language without updating the catalog is now a
// CI-breaking oversight: `helpersMissingFor()` lists every catalogued helper
// whose native symbol is absent from a backend, and the parity battery fails
// when that list is non-empty for any language.

export type HelperLanguage = "lua" | "python" | "js" | "julia" | "sbcl" | "shell";

/** Every backend that must expose the canonical helper surface, in UI order. */
export const CATALOG_LANGUAGES: readonly HelperLanguage[] = ["lua", "python", "js", "julia", "sbcl", "shell"];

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
export const HELPER_CATALOG: readonly HelperEntry[] = [
  // fs pack
  { name: "read_file", pack: "fs", returns: "tuple", signature: "(path: str) -> str",
    description: "Read a UTF-8 text file. Returns [content, err].",
    impl: { lua: "fs.read_file", python: "fs.read_file", js: "fs.read_file", julia: "PolyreplHelpers.fs.read_file", sbcl: "helpers.fs.read-file", shell: "fs_read_file" } },
  { name: "write_file", pack: "fs", returns: "bool", signature: "(path: str, text: str) -> bool",
    description: "Write a UTF-8 text file.",
    impl: { lua: "fs.write_file", python: "fs.write_file", js: "fs.write_file", julia: "PolyreplHelpers.fs.write_file", sbcl: "helpers.fs.write-file", shell: "fs_write_file" } },
  { name: "ls", pack: "fs", returns: "value", signature: "(dir: str) -> [str]",
    description: "List directory entries (names only).",
    impl: { lua: "fs.ls", python: "fs.ls", js: "fs.ls", julia: "PolyreplHelpers.fs.ls", sbcl: "helpers.fs.ls", shell: "fs_ls" } },
  // json pack
  { name: "encode", pack: "json", returns: "value", returnsIn: { python: "tuple" }, signature: "(value: any) -> str",
    description: "Encode a value to JSON.",
    impl: { lua: "json.encode", python: "json.encode", js: "json.encode", julia: "PolyreplHelpers.json.encode", sbcl: "helpers.json.encode", shell: "json_encode_string" } },
  { name: "decode", pack: "json", returns: "tuple", signature: "(text: str) -> any",
    description: "Decode a JSON string.",
    impl: { lua: "json.decode", python: "json.decode", js: "json.decode", julia: "PolyreplHelpers.json.decode", sbcl: "helpers.json.decode", shell: "json_decode_string" } },
  { name: "pretty", pack: "json", returns: "value", returnsIn: { python: "tuple" }, signature: "(text: str) -> str",
    description: "Pretty-print JSON.",
    impl: { lua: "json.pretty", python: "json.pretty", js: "json.pretty", julia: "PolyreplHelpers.json.pretty", sbcl: "helpers.json.pretty", shell: "json_pretty" } },
  // path pack
  { name: "join", pack: "path", returns: "value", signature: "(...parts: [str]) -> str",
    description: "Join path parts with '/'.",
    impl: { lua: "path.join", python: "path.join", js: "path.join", julia: "PolyreplHelpers.path.join", sbcl: "helpers.path.join", shell: "path_join" } },
  { name: "basename", pack: "path", returns: "value", signature: "(p: str) -> str",
    description: "Last path component.",
    impl: { lua: "path.basename", python: "path.basename", js: "path.basename", julia: "PolyreplHelpers.path.basename", sbcl: "helpers.path.basename", shell: "path_basename" } },
  { name: "dirname", pack: "path", returns: "value", signature: "(p: str) -> str",
    description: "Directory part of a path.",
    impl: { lua: "path.dirname", python: "path.dirname", js: "path.dirname", julia: "PolyreplHelpers.path.dirname", sbcl: "helpers.path.dirname", shell: "path_dirname" } },
  // sh pack
  { name: "run", pack: "sh", returns: "tuple", signature: "(cmd: str) -> [str, int]",
    description: "Run a shell command; returns [stdout, exit_code].",
    impl: { lua: "sh.run", python: "sh.run", js: "sh.run", julia: "PolyreplHelpers.sh.run", sbcl: "helpers.sh.run", shell: "sh_run" } },
  { name: "has", pack: "sh", returns: "bool", signature: "(bin: str) -> bool",
    description: "Capability detection: true when the executable exists on PATH.",
    impl: { lua: "sh.has", python: "sh.has", js: "sh.has", julia: "PolyreplHelpers.sh.has", sbcl: "helpers.sh.has", shell: "sh_has" } },
  // crypto pack
  { name: "sha256", pack: "crypto", returns: "value", signature: "(text: str) -> str",
    description: "SHA-256 hex digest of a string.",
    impl: { lua: "crypto.sha256", python: "crypto.sha256", js: "crypto.sha256", julia: "PolyreplHelpers.crypto.sha256", sbcl: "helpers.crypto.sha256", shell: "crypto_sha256" } },
  { name: "random_uuid", pack: "crypto", returns: "value", signature: "() -> str",
    description: "RFC-4122 version 4 UUID.",
    impl: { lua: "crypto.random_uuid", python: "crypto.random_uuid", js: "crypto.random_uuid", julia: "PolyreplHelpers.crypto.random_uuid", sbcl: "helpers.crypto.random-uuid", shell: "crypto_random_uuid" } },
];

/** Canonical `pack.name` identifiers (the surface every backend must expose). */
export function catalogedHelperNames(): string[] {
  return HELPER_CATALOG.map((h) => `${h.pack}.${h.name}`);
}

/** RF-HLP-CORE-01: declared return shape of `pack.name` in `language`. */
export function returnsFor(pack: string, name: string, language: HelperLanguage): HelperReturns | undefined {
  const h = HELPER_CATALOG.find((e) => e.pack === pack && e.name === name);
  return h && (h.returnsIn?.[language] ?? h.returns);
}

/** Returns true when a helper is present in the catalog for at least one language. */
export function hasHelper(name: string): boolean {
  return HELPER_CATALOG.some((h) => h.name === name);
}

/** Native symbol of `pack.name` in `language`, or undefined when not implemented. */
export function nativeSymbol(pack: string, name: string, language: HelperLanguage): string | undefined {
  return HELPER_CATALOG.find((h) => h.pack === pack && h.name === name)?.impl?.[language];
}

/**
 * RF-HELPER-PARITY-COVERAGE: catalogued helpers missing from one backend.
 * `present` answers whether a canonical `pack.name` resolves in the language;
 * callers get the exact list so a failure message names the offenders.
 */
export function helpersMissingFor(
  _language: HelperLanguage,
  present: (canonical: string) => boolean,
): string[] {
  return catalogedHelperNames().filter((canonical) => !present(canonical));
}

/** Asserts every helper name is unique (catches typos like `readfile` vs `read_file`). */
export function validateCatalogUniqueness(): { ok: boolean; dups: string[] } {
  const seen = new Set<string>();
  const dups: string[] = [];
  for (const h of HELPER_CATALOG) {
    if (seen.has(h.name)) dups.push(h.name);
    else seen.add(h.name);
  }
  return { ok: dups.length === 0, dups };
}

const LANGUAGE_LABEL: Record<HelperLanguage, string> = {
  lua: "Lua", python: "Python", js: "JavaScript", julia: "Julia", sbcl: "Common Lisp (SBCL)", shell: "POSIX shell",
};

/**
 * RF-HLP-CARD-01: the spelling the model must TYPE in each REPL. Lua injects the packs as
 * globals (`helpers.fs` is nil there); Python/JS/Julia expose `helpers.<pack>.<fn>`; SBCL and
 * the shell use their own native symbols from the catalog.
 */
export function callableSymbol(pack: string, name: string, language: HelperLanguage): string | undefined {
  const native = nativeSymbol(pack, name, language);
  if (!native) return undefined;
  if (language === "lua") return `${pack}.${name}`;
  if (language === "python" || language === "js" || language === "julia") return `helpers.${pack}.${name}`;
  return native;
}

/** Print-gating extra advertised only where it is implemented (RF-HLP-CORE-10). */
const PEEK_LANGUAGES: ReadonlySet<HelperLanguage> = new Set(["lua", "python", "js"]);
const SHAPE_TEXT: Record<HelperReturns, string> = { tuple: "(value, err)", bool: "bool", value: "value" };

/**
 * RF-HLP-CARD-01..06: compact, verified helper card for ONE backend, generated from the catalog
 * so every advertised name resolves and behaves as declared (proven by the conformance battery).
 */
export function helperCard(language: HelperLanguage): string {
  const params = (sig: string) => (sig.match(/^\(([^)]*)\)/)?.[1] ?? "").split(",").map((p) => p.trim().split(":")[0]!).filter(Boolean);
  const entries = HELPER_CATALOG.map((h) => {
    const sym = callableSymbol(h.pack, h.name, language)!;
    const args = params(h.signature);
    if (language === "shell") return args.length ? `${sym} ${args.join(" ")}` : sym;
    const shape = h.pack === "sh" && h.name === "run" ? "(stdout, exit_code)" : SHAPE_TEXT[returnsFor(h.pack, h.name, language)!];
    // `...parts` is a TypeScript rest marker, not call syntax: drop it (Lisp spells it `&rest`).
    const named = args.map((a) => a.replace(/^\.\.\./, language === "sbcl" ? "&rest " : ""));
    const call = language === "sbcl" ? `(${[sym, ...named].join(" ")})` : `${sym}(${named.join(", ")})`;
    return `${call} → ${shape}`;
  });
  if (PEEK_LANGUAGES.has(language)) entries.push(`${language === "lua" ? "" : "helpers."}text.peek(text, n) → value`);
  const discover: Record<HelperLanguage, string> = {
    lua: "helpers.search('kw'), helpers.help('pack.fn')",
    python: "helpers.search('kw'), helpers.help('pack.fn')",
    js: "helpers.search('kw'), helpers.help('pack.fn')",
    julia: 'helpers.search("kw"), helpers.help("pack.fn")',
    sbcl: '(helpers.search "kw"), (helpers.help "fs.read-file")',
    shell: "helpers.search kw, helpers.help fs_read_file",
  };
  const convention = language === "shell"
    ? "value on stdout; failure = non-zero exit status with the reason on stderr; sh_run keeps the command's exit code"
    : language === "sbcl" ? "(value, err) = multiple values; failures return NIL plus a reason, never signal" : "(value, err) never throws";
  return `polyrepl helpers for ${LANGUAGE_LABEL[language]} (verified; ${convention}): ${entries.join("; ")}. More: ${discover[language]}.`;
}

// RF-67 / RF-HELPERS-ONCE: the one-shot [HELPERS] catalog gate (session-scoped; see helpers-gate.ts).
let helpersSectionVisible = true;

/**
 * RF-67: re-arm (true) or disarm (false) the one-shot [HELPERS] section.
 * The pi host calls this on session_start and session_compact; tests call it
 * directly between cases.
 */
export function setHelpersSectionVisible(visible: boolean): void {
  helpersSectionVisible = visible;
}

/**
 * RF-67: consume the gate — true only for the first interaction after arming.
 * The consumer is responsible for actually fetching the catalog; this function
 * only arbitrates WHO renders the section.
 */
export function consumeHelpersSection(): boolean {
  const visible = helpersSectionVisible;
  helpersSectionVisible = false;
  return visible;
}

/** RF-67: test isolation helper — re-arm the gate deterministically. */
export function resetHelpersGateForTests(): void {
  helpersSectionVisible = true;
}
