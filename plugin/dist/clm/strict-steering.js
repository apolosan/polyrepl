export const DEFAULT_STRICT_CONFIG = {
    enabled: false,
    noEditUserMessages: true,
    requireCompactConfirm: true,
};
export function isStrictSteering(cfg) {
    return cfg.enabled;
}
export function enforceStrictSteering(a, cfg) {
    if (!cfg.enabled)
        return;
    if (a.action === "edit-user" && cfg.noEditUserMessages) {
        throw new Error("strictSteering: editing user messages is not allowed");
    }
    if (a.action === "compact" && cfg.requireCompactConfirm && !a.confirmed) {
        throw new Error("strictSteering: compact requires explicit confirmation (confirmed=true)");
    }
}
