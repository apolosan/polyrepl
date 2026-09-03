// RF-320: envelope.ts STATE block truncates AGENT_STATE key list at 50
// entries with a "..." suffix while preserving the total count.
// Prevents the [STATE] section from polluting the [PYREPL] / [LUAREPL]
// envelope output when AGENT_STATE grows large.
import { describe, expect, it } from "vitest";
import { buildEnvelope } from "../../src/repl/envelope.js";

const KEY_ENV = { lua: "5.5", rep: "lua5.5 -i", polyrepl: "0.10.5" };

describe("envelope.ts [STATE] display truncation (RF-320)", () => {
  it("RF-320: stateKeys.length <= 50 renders the full list without ellipsis", () => {
    const keys = Array.from({ length: 50 }, (_, i) => `key_${i}_descriptive`);
    const env = buildEnvelope({
      env: KEY_ENV,
      stateKeys: keys,
      agentVersion: 1,
      input: "x",
      output: "y",
    });
    // Find the [STATE] section body
    const m = env.match(/## \[STATE\]\n```text\n([\s\S]*?)```/);
    expect(m).not.toBeNull();
    const body = m![1];
    expect(body).toContain("key_0_descriptive");
    expect(body).toContain("key_49_descriptive");
    expect(body).not.toContain("...");
    expect(body).toMatch(/\(50 entries/);
  });

  it("RF-320: stateKeys.length > 50 truncates the list and appends '...'", () => {
    const keys = Array.from({ length: 205 }, (_, i) => `key_${i}_descriptive`);
    const env = buildEnvelope({
      env: KEY_ENV,
      stateKeys: keys,
      agentVersion: 1,
      input: "x",
      output: "y",
    });
    const m = env.match(/## \[STATE\]\n```text\n([\s\S]*?)```/);
    expect(m).not.toBeNull();
    const body = m![1];
    // First 50 keys visible
    expect(body).toContain("key_0_descriptive");
    expect(body).toContain("key_49_descriptive");
    // Keys beyond 50 NOT visible
    expect(body).not.toContain("key_50_descriptive,");
    // Ellipsis present
    expect(body).toMatch(/,\s*\.\.\./);
    // Total count preserved
    expect(body).toMatch(/\(205 entries/);
  });

  it("RF-320: empty stateKeys renders '(0 entries...)' without ellipsis", () => {
    const env = buildEnvelope({
      env: KEY_ENV,
      stateKeys: [],
      agentVersion: 1,
      input: "x",
      output: "y",
    });
    const m = env.match(/## \[STATE\]\n```text\n([\s\S]*?)```/);
    const body = m![1];
    expect(body).toMatch(/\(0 entries/);
    expect(body).not.toContain("...");
  });

  it("RF-320: exactly 51 keys triggers the truncation (boundary)", () => {
    const keys = Array.from({ length: 51 }, (_, i) => `key_${i}_descriptive`);
    const env = buildEnvelope({
      env: KEY_ENV,
      stateKeys: keys,
      agentVersion: 1,
      input: "x",
      output: "y",
    });
    const m = env.match(/## \[STATE\]\n```text\n([\s\S]*?)```/);
    const body = m![1];
    expect(body).toMatch(/,\s*\.\.\./);
    expect(body).toMatch(/\(51 entries/);
  });
});
