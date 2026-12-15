// RF-96: single source of truth for the package version. Reads package.json once
// at module-init time and caches the result. The single `polyrepl` tool
// surfaces this version under the canonical `polyrepl=` key in the [ENV] line.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
let _cached = null;
/** Reads package.json (one IO call, cached for the process lifetime). */
export function getPolyreplVersion() {
    if (_cached !== null)
        return _cached;
    try {
        const moduleDir = path.dirname(fileURLToPath(import.meta.url));
        // Walk up from src/version.ts to find package.json (works in dev — `bunx vitest`,
        // // and in production — `dist/` after `bun run build`).
        const candidates = [
            path.resolve(moduleDir, "..", "package.json"),
            path.resolve(moduleDir, "..", "..", "package.json"),
            path.resolve(moduleDir, "..", "..", "..", "package.json"),
        ];
        for (const p of candidates) {
            if (fs.existsSync(p)) {
                const pkg = JSON.parse(fs.readFileSync(p, "utf8"));
                if (typeof pkg.version === "string") {
                    _cached = pkg.version;
                    return _cached;
                }
            }
        }
    }
    catch {
        // fall through
    }
    _cached = "0.0.0";
    return _cached;
}
/** RF-96 + RF-330: the eagerly-evaluated constant form (used by importers that
 * want a static reference, e.g. the bare `/polyrepl` menu title). */
export const POLYREPL_VERSION = getPolyreplVersion();
