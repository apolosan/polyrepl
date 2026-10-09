// src/clm/strict-steering.ts
// RF-CLM-031: strictSteering mode in polyrepl CLM.
// When enabled, edits to user messages require an extra override and
// compaction requires explicit confirmation.
export interface StrictSteeringConfig {
  enabled: boolean;
  noEditUserMessages: boolean;
  requireCompactConfirm: boolean;
}

export const DEFAULT_STRICT_CONFIG: StrictSteeringConfig = {
  enabled: false,
  noEditUserMessages: true,
  requireCompactConfirm: true,
};

export function isStrictSteering(cfg: StrictSteeringConfig): boolean {
  return cfg.enabled;
}

export interface StrictAction {
  action: string;
  confirmed?: boolean;
}

export function enforceStrictSteering(a: StrictAction, cfg: StrictSteeringConfig): void {
  if (!cfg.enabled) return;
  if (a.action === "edit-user" && cfg.noEditUserMessages) {
    throw new Error("strictSteering: editing user messages is not allowed");
  }
  if (a.action === "compact" && cfg.requireCompactConfirm && !a.confirmed) {
    throw new Error("strictSteering: compact requires explicit confirmation (confirmed=true)");
  }
}
