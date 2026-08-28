// RF-92 (plan 4.3/10): per-message HMAC-SHA256 signature verification,
// byte-compatible with jupyter_client Session.sign (connection-file key).
// Canonical vector: tests/fixtures/kernel-hmac-vector.json (python3 stdlib hmac).
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  computeJupyterSignature,
  verifyJupyterSignature,
} from "../../src/repl/jupyter-hmac.js";

interface HmacVector {
  key: string;
  signature: string;
  message: {
    header: Record<string, unknown>;
    parent_header: Record<string, unknown>;
    metadata: Record<string, unknown>;
    content: Record<string, unknown>;
  };
}
const vector = JSON.parse(
  fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "kernel-hmac-vector.json"),
    "utf8",
  ),
) as HmacVector;

describe("jupyter channel signature (RF-92)", () => {
  it("RF-92: computed signature matches the python-side reference vector", () => {
    const computed = computeJupyterSignature(vector.key, vector.message);
    expect(computed).toBe(vector.signature);
  });

  it("RF-92: verify accepts the authentic signature and rejects a wrong-key signature", () => {
    expect(verifyJupyterSignature(vector.key, vector.signature, vector.message)).toBe(true);
    expect(verifyJupyterSignature("deadbeef", vector.signature, vector.message)).toBe(false);
  });

  it("RF-92: mutating any message field invalidates the signature", () => {
    const tampered = {
      ...vector.message,
      content: { ...vector.message.content, code: "print(2)" },
    };
    expect(verifyJupyterSignature(vector.key, vector.signature, tampered)).toBe(false);
    expect(computeJupyterSignature(vector.key, tampered)).not.toBe(vector.signature);
  });
});
