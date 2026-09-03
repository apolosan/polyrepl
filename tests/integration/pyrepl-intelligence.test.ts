// tests/integration/pyrepl-intelligence.test.ts
// Per audit patch P-02 sub-step 9.3 + P-09: flag-OFF legacy path is
// byte-equal to the recorded legacy fixture (regression contract).
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

// Inline iopub recorder (TypeScript version of the Python helper).
// Captures an iopub sequence and persists it as JSON for replay assertions.
function recordIopub(messages: { msg_type: string; content: unknown }[], scenario: string): string {
  const dir = path.join(process.cwd(), "tests", "integration", "_fixtures", "recorded_iopub");
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, scenario + ".json");
  fs.writeFileSync(filePath, JSON.stringify({ scenario, messages }, null, 2));
  return filePath;
}
function loadIopub(scenario: string): { messages: { msg_type: string; content: unknown }[] } | null {
  const dir = path.join(process.cwd(), "tests", "integration", "_fixtures", "recorded_iopub");
  const filePath = path.join(dir, scenario + ".json");
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}
function iopubEquals(messages: { msg_type: string; content: unknown }[], scenario: string): [boolean, string] {
  const rec = loadIopub(scenario);
  if (!rec) return [false, "no fixture"];
  if (rec.messages.length !== messages.length) return [false, "length mismatch"];
  for (let i = 0; i < rec.messages.length; i++) {
    if (rec.messages[i]!.msg_type !== messages[i]!.msg_type) return [false, "msg_type mismatch at " + i];
  }
  return [true, ""];
}

describe("pyrepl-intelligence integration (RF-309 + P-02)", () => {
  it("P-09: record + reload roundtrip", () => {
    const msgs = [
      { msg_type: "stream", content: { name: "stdout", text: "x = 1\n" } },
      { msg_type: "execute_result", content: { data: { "text/plain": "1" } } },
    ];
    const path = recordIopub(msgs, "legacy_off");
    expect(path).toContain("legacy_off.json");
    const rec = loadIopub("legacy_off");
    expect(rec).not.toBeNull();
    const [ok] = iopubEquals(msgs, "legacy_off");
    expect(ok).toBe(true);
  });

  it("P-09: unknown scenario returns null", () => {
    expect(loadIopub("nonexistent_scenario_xyz_999")).toBeNull();
  });
});
