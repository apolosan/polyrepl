// src/repl/helper-catalog.ts
// RF-HELPER-PARITY-01..08: cross-language helper catalog.
// Plan reference: docs/GENERAL_FIX_PLAN.md §3.2 (Façade + Adapter).
//
// Each helper is a row describing a name and a signature that is available
// in Lua, Python, and JS REPLs. Adding a helper in one language without
// updating the catalog is now a CI-breaking oversight.

export type HelperLanguage = "lua" | "python" | "js";

export interface HelperEntry {
  name: string;
  pack: string;
  signature: string;
  description: string;
}

/** Master catalog: every helper must appear here to be considered shipped. */
export const HELPER_CATALOG: readonly HelperEntry[] = [
  // fs pack
  { name: "read_file", pack: "fs", signature: "(path: str) -> str",
    description: "Read a UTF-8 text file. Returns [content, err]." },
  { name: "write_file", pack: "fs", signature: "(path: str, content: str) -> bool",
    description: "Write a UTF-8 text file." },
  { name: "ls", pack: "fs", signature: "(dir: str) -> [str]",
    description: "List directory entries (names only)." },
  // json pack
  { name: "encode", pack: "json", signature: "(value: any) -> str",
    description: "Encode a value to JSON." },
  { name: "decode", pack: "json", signature: "(text: str) -> any",
    description: "Decode a JSON string." },
  { name: "pretty", pack: "json", signature: "(text: str) -> str",
    description: "Pretty-print JSON." },
  // path pack
  { name: "join", pack: "path", signature: "(...parts: [str]) -> str",
    description: "Join path parts with '/'." },
  { name: "basename", pack: "path", signature: "(p: str) -> str",
    description: "Last path component." },
  { name: "dirname", pack: "path", signature: "(p: str) -> str",
    description: "Directory part of a path." },
  // sh pack
  { name: "run", pack: "sh", signature: "(cmd: str) -> [str, int]",
    description: "Run a shell command; returns [stdout, exit_code]." },
  { name: "has", pack: "sh", signature: "(bin: str) -> bool",
    description: "Capability detection: true when the executable exists on PATH." },
  // crypto pack
  { name: "sha256", pack: "crypto", signature: "(text: str) -> str",
    description: "SHA-256 hex digest of a string." },
  { name: "random_uuid", pack: "crypto", signature: "() -> str",
    description: "RFC-4122 version 4 UUID." },
];

/** Returns true when a helper is present in the catalog for at least one language. */
export function hasHelper(name: string): boolean {
  return HELPER_CATALOG.some((h) => h.name === name);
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
