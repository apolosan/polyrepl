// src/mcp/channel-auth.ts
//
// RF-CONF-16: constant-time comparison of the MCP channel token.
//
// The accept/reject decision is made from ONE fixed-length comparison per
// frame, so the position of the first differing byte cannot change the work
// done (no `!==` short-circuit) and the token length never leaks. Inputs are
// hashed to a fixed digest before the (possibly injected) comparison runs, so
// operands always have identical length even for mismatched/short inputs.
//
// Replay protection is NOT provided here — it would require a nonce/sequence
// in the frame protocol and break existing clients (Julia/SBCL/shell shims).
import * as crypto from "node:crypto";
/**
 * Returns true only when `a` and `b` are non-empty strings denoting the same
 * token. Never throws; absent/empty inputs are rejected before any comparison.
 */
export function channelTokensMatch(a, b, opts = {}) {
    if (typeof a !== "string" || typeof b !== "string")
        return false;
    if (a.length === 0 || b.length === 0)
        return false;
    const digestA = crypto.createHash("sha256").update(a).digest();
    const digestB = crypto.createHash("sha256").update(b).digest();
    const compare = opts.compare ??
        ((x, y) => {
            if (x.length !== y.length)
                return false;
            return crypto.timingSafeEqual(x, y);
        });
    return compare(digestA, digestB);
}
