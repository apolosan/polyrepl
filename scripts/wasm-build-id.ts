// RF-WASM-01 — build identity for the WASM core artifact.
//
// The artifact (`assets/polyrepl_core.wasm`) is committed while its sources live
// in `crates/polyrepl-core/`. Without a recorded identity, "source edited,
// artifact not rebuilt" and "artifact copied from another build" are both
// invisible to the test suite and to CI (no cargo there).
//
// `bun run build:wasm` writes `assets/polyrepl_core.build-id`:
//
//   { "sources": "sha256:…", "artifact": "sha256:…", "bytes": N }
//
// `tests/unit/wasm-core-artifact-freshness.test.ts` recomputes both digests and
// fails on any mismatch. Toolchain-independent: it needs no cargo.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Digest of everything that determines the artifact: crate sources + corpus. */
export const SOURCE_INPUTS = [
  resolve(ROOT, "crates/polyrepl-core/Cargo.toml"),
  resolve(ROOT, "crates/polyrepl-core/src"),
  resolve(ROOT, "tests/fixtures/wasm-core/corpus.json"),
] as const;

export const ARTIFACT_PATH = resolve(ROOT, "assets/polyrepl_core.wasm");
export const BUILD_ID_PATH = resolve(ROOT, "assets/polyrepl_core.build-id");

/** sha256 of a list of files, ordered by path so the digest is stable. */
export function digestFiles(paths: string[]): string {
  const hash = createHash("sha256");
  for (const path of [...paths].sort()) {
    hash.update(relative(ROOT, path).split("\\").join("/"));
    hash.update("\0");
    hash.update(readFileSync(path));
    hash.update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
}

/** Every `.rs` file under a directory, recursively. */
function rustFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...rustFiles(full));
    else if (entry.name.endsWith(".rs")) out.push(full);
  }
  return out;
}

/** The digest inputs expanded (directories flattened). */
export function sourceFiles(): string[] {
  const files: string[] = [];
  for (const input of SOURCE_INPUTS) {
    const stat = statSync(input, { throwIfNoEntry: false });
    if (!stat) continue;
    if (stat.isDirectory()) files.push(...rustFiles(input));
    else files.push(input);
  }
  return files;
}

export interface WasmBuildId {
  sources: string;
  artifact: string;
  bytes: number;
}

/** Compute the identity of the current tree + the current artifact. */
export function computeBuildId(): WasmBuildId {
  const artifact = readFileSync(ARTIFACT_PATH);
  return {
    sources: digestFiles(sourceFiles()),
    artifact: `sha256:${createHash("sha256").update(artifact).digest("hex")}`,
    bytes: artifact.byteLength,
  };
}

/** Read the recorded identity, or `null` when the file is absent/unparsable. */
export function readBuildId(): WasmBuildId | null {
  try {
    const parsed = JSON.parse(readFileSync(BUILD_ID_PATH, "utf8")) as Partial<WasmBuildId>;
    if (typeof parsed.sources !== "string" || typeof parsed.artifact !== "string") return null;
    return { sources: parsed.sources, artifact: parsed.artifact, bytes: Number(parsed.bytes ?? 0) };
  } catch {
    return null;
  }
}

/** Write the identity next to the artifact (called by `bun run build:wasm`). */
export function writeBuildId(): WasmBuildId {
  const id = computeBuildId();
  writeFileSync(BUILD_ID_PATH, `${JSON.stringify(id, null, 2)}\n`, "utf8");
  return id;
}

if (import.meta.main) {
  const id = writeBuildId();
  process.stdout.write(
    `wrote ${relative(ROOT, BUILD_ID_PATH)} (${id.bytes} bytes, ${id.sources.slice(0, 20)}…)\n`,
  );
}
