const HOST_INJECTED_METHODS = [
    "preamble",
    "buildGlobalsChunk",
    "buildHostCallTurnChunk",
    "buildHostResumeChunk",
    "restoreSnippet",
    "dumpSnippet",
    "catalogSnippet",
];
/** RF-SEAM-03: capability check — does this backend inject its own source? */
export function isHostInjected(backend) {
    const candidate = backend;
    return HOST_INJECTED_METHODS.every((name) => typeof candidate[name] === "function");
}
/**
 * RF-SEAM-03: narrow, or fail with the reason. Used once per consumer so the
 * absent-capability case is a startup error with a name, not a `TypeError` from
 * calling `undefined` halfway through a turn.
 */
export function requireHostInjected(backend) {
    if (isHostInjected(backend))
        return backend;
    throw new Error(`backend "${backend.language}" owns its wire protocol and cannot be driven by host-injected source `
        + `(missing capability: ${HOST_INJECTED_METHODS.filter((name) => typeof backend[name] !== "function").join(", ")})`);
}
