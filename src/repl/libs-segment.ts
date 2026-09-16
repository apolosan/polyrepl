import * as fs from "node:fs";
import * as path from "node:path";
/**
 * RF-734..RF-736 (S14) — the `libs=` segment of `[ENV]`.
 *
 * Every turn must answer: which heavy libraries can I import RIGHT NOW, and which are absent but
 * provisionable? The segment rides INSIDE the existing `[ENV]` body (no new label: RF-06 stays frozen),
 * within a hard byte budget, and every value is sanitized first — the manifest is a file any instance can
 * ship, so a crafted value must never be able to start a new envelope section.
 */

/** Hard budget for the segment itself; `[ENV]` has its own, larger budget. */
export const LIBS_SEGMENT_MAX_BYTES = 160;
/** Strict allowlist for a library name: anything else is refused, not repaired. */
const NAME_RE = /^[A-Za-z0-9._+-]{1,32}$/;
const VERSION_RE = /[^A-Za-z0-9._+-]/g;

export interface LibsManifestEntry {
  name?: string;
  version?: string;
}

export interface LibsManifest {
  present?: LibsManifestEntry[];
  absent?: string[];
}

function cleanName(value: unknown): string {
  const name = String(value ?? "").trim();
  return NAME_RE.test(name) ? name : "";
}

function cleanVersion(value: unknown): string {
  return String(value ?? "").replace(VERSION_RE, "").slice(0, 32);
}

/**
 * One ASCII line: `numpy2.5.3 polars1.44.1 ensure:scipy,pandas`. Returns `""` when there is nothing
 * truthful to say (no manifest, or an empty inventory), so the caller can omit the segment entirely.
 */
export function formatLibsSegment(manifest: LibsManifest | undefined): string {
  const present = (manifest?.present ?? [])
    .map((row) => ({ name: cleanName(row?.name), version: cleanVersion(row?.version) }))
    .filter((row) => row.name !== "")
    .map((row) => `${row.name}${row.version}`);
  const absent = (manifest?.absent ?? []).map(cleanName).filter((name) => name !== "");
  if (present.length === 0 && absent.length === 0) return "";
  let line = present.length > 0 ? present.join(" ") : "";
  if (absent.length > 0) {
    const ensure = `ensure:${absent.join(",")}`;
    line = line === "" ? ensure : `${line} ${ensure}`;
  }
  if (line.length > LIBS_SEGMENT_MAX_BYTES) {
    // Drop whole tokens from the end (never mid-token): a truncated name would be a lie.
    let kept = line.slice(0, LIBS_SEGMENT_MAX_BYTES);
    const cut = kept.lastIndexOf(" ");
    line = cut > 0 ? kept.slice(0, cut) : kept.slice(0, LIBS_SEGMENT_MAX_BYTES);
  }
  return line;
}


/** Manifest location, relative to the project root (written by the Python probe). */
export const LIBS_MANIFEST_REL = path.join(".agent", "libs.json");

/**
 * Read the manifest. Never throws and never fabricates: absent, unreadable or foreign-shaped files
 * degrade to `undefined`, so `formatLibsSegment` can simply omit the segment.
 */
export function readLibsManifest(projectRoot: string): LibsManifest | undefined {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(projectRoot, LIBS_MANIFEST_REL), "utf8"));
    return parsed && typeof parsed === "object" ? (parsed as LibsManifest) : undefined;
  } catch {
    return undefined;
  }
}
