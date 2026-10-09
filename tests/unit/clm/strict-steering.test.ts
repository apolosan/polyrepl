// tests/unit/clm/strict-steering.test.ts
// RF-CLM-031: strictSteering mode (enforced by Commit 7 in polyrepl).
import { describe, expect, it } from "vitest";
import {
  isStrictSteering,
  enforceStrictSteering,
  DEFAULT_STRICT_CONFIG,
  type StrictSteeringConfig,
} from "../../../src/clm/strict-steering.js";

describe("strict-steering (RF-CLM-031)", () => {
  it("RF-CLM-031: isStrictSteering returns true when enabled=true", () => {
    expect(isStrictSteering({ ...DEFAULT_STRICT_CONFIG, enabled: true })).toBe(true);
  });

  it("RF-CLM-031: isStrictSteering returns false when enabled=false", () => {
    expect(isStrictSteering({ ...DEFAULT_STRICT_CONFIG, enabled: false })).toBe(false);
  });

  it("RF-CLM-031: enforceStrictSteering rejects edit-user action when noEditUserMessages=true", () => {
    const cfg: StrictSteeringConfig = { ...DEFAULT_STRICT_CONFIG, enabled: true, noEditUserMessages: true };
    expect(() => enforceStrictSteering({ action: "edit-user" }, cfg)).toThrow(/user/i);
  });

  it("RF-CLM-031: enforceStrictSteering allows edit-user when noEditUserMessages=false", () => {
    const cfg: StrictSteeringConfig = { ...DEFAULT_STRICT_CONFIG, enabled: true, noEditUserMessages: false };
    expect(() => enforceStrictSteering({ action: "edit-user" }, cfg)).not.toThrow();
  });

  it("RF-CLM-031: enforceStrictSteering rejects compact-without-confirm when requireCompactConfirm=true", () => {
    const cfg: StrictSteeringConfig = { ...DEFAULT_STRICT_CONFIG, enabled: true, requireCompactConfirm: true };
    expect(() => enforceStrictSteering({ action: "compact", confirmed: false }, cfg)).toThrow(/confirm/i);
  });

  it("RF-CLM-031: enforceStrictSteering allows compact with confirmed:true", () => {
    const cfg: StrictSteeringConfig = { ...DEFAULT_STRICT_CONFIG, enabled: true, requireCompactConfirm: true };
    expect(() => enforceStrictSteering({ action: "compact", confirmed: true }, cfg)).not.toThrow();
  });

  it("RF-CLM-031: enforceStrictSteering is a no-op when not enabled", () => {
    const cfg: StrictSteeringConfig = { ...DEFAULT_STRICT_CONFIG, enabled: false };
    expect(() => enforceStrictSteering({ action: "edit-user" }, cfg)).not.toThrow();
  });
});
