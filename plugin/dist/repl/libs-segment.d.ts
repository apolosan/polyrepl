/**
 * RF-734..RF-736 (S14) — the `libs=` segment of `[ENV]`.
 *
 * Every turn must answer: which heavy libraries can I import RIGHT NOW, and which are absent but
 * provisionable? The segment rides INSIDE the existing `[ENV]` body (no new label: RF-06 stays frozen),
 * within a hard byte budget, and every value is sanitized first — the manifest is a file any instance can
 * ship, so a crafted value must never be able to start a new envelope section.
 */
/** Hard budget for the segment itself; `[ENV]` has its own, larger budget. */
export declare const LIBS_SEGMENT_MAX_BYTES = 160;
export interface LibsManifestEntry {
    name?: string;
    version?: string;
}
export interface LibsManifest {
    present?: LibsManifestEntry[];
    absent?: string[];
}
/**
 * One ASCII line: `numpy2.5.3 polars1.44.1 ensure:scipy,pandas`. Returns `""` when there is nothing
 * truthful to say (no manifest, or an empty inventory), so the caller can omit the segment entirely.
 */
export declare function formatLibsSegment(manifest: LibsManifest | undefined): string;
/** Manifest location, relative to the project root (written by the Python probe). */
export declare const LIBS_MANIFEST_REL: string;
/**
 * Read the manifest. Never throws and never fabricates: absent, unreadable or foreign-shaped files
 * degrade to `undefined`, so `formatLibsSegment` can simply omit the segment.
 */
export declare function readLibsManifest(projectRoot: string): LibsManifest | undefined;
