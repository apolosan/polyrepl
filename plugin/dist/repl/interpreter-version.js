// RF-ENV-LABEL: the interpreter version shown in the Julia / Common Lisp [ENV] line, read from the
// interpreter itself (`julia --version`, `sbcl --version`). Probed lazily and synchronously (once per
// binary, 3 s cap); never throws; an unknown answer is "?" and is NOT cached, so a later install is picked up.
import { spawnSync } from "node:child_process";
const PATTERNS = {
    julia: /julia version (\S+)/i,
    sbcl: /^SBCL (\S+)/im,
};
/** Pure: the version token of an interpreter's `--version` output, or "?". */
export function parseInterpreterVersion(kind, output) {
    return PATTERNS[kind].exec(output)?.[1] ?? "?";
}
const defaultRun = (bin) => {
    const r = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 3000 });
    if (r.error)
        throw r.error;
    return `${r.stdout ?? ""}${r.stderr ?? ""}`;
};
const cache = new Map();
/** The version of `bin` (an interpreter of `kind`), probed once; "?" when unknown. */
export function interpreterVersion(kind, bin, run = defaultRun) {
    const key = `${kind}:${bin}`;
    const hit = cache.get(key);
    if (hit !== undefined)
        return hit;
    let version = "?";
    try {
        version = parseInterpreterVersion(kind, run(bin));
    }
    catch {
        version = "?";
    }
    if (version !== "?")
        cache.set(key, version);
    return version;
}
export function resetInterpreterVersionCacheForTests() {
    cache.clear();
}
