// RF-92 (plan §4.3/§10): Jupyter wire-message HMAC-SHA256 signing, byte
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
// compatible with jupyter_client Session.sign: hmac over the concatenation of
// the four compactly JSON-serialized parts (header|parent_header|metadata|
// content) with the connection-file key. The bridge enforces verification on
// every inbound message; this module mirrors the algorithm host-side for
// fixtures/verification parity (canonical vector: tests/fixtures/kernel-hmac-vector.json).
import { createHmac, timingSafeEqual } from "node:crypto";
export interface JupyterSignedMessage {
  header: unknown;
  parent_header: unknown;
  metadata: unknown;
  content: unknown;
}
function pack(part: unknown): string {
  const v = part ?? {};
  return JSON.stringify(v);
}
export function computeJupyterSignature(key: string, message: JupyterSignedMessage): string {
  const body = [message.header, message.parent_header, message.metadata, message.content]
    .map(pack)
    .join("");
  return createHmac("sha256", key).update(body, "utf8").digest("hex");
}
export function verifyJupyterSignature(key: string, signature: string, message: JupyterSignedMessage): boolean {
  const expected = computeJupyterSignature(key, message);
  const a = Buffer.from(signature, "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
