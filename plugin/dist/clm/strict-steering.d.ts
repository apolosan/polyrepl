export interface StrictSteeringConfig {
    enabled: boolean;
    noEditUserMessages: boolean;
    requireCompactConfirm: boolean;
}
export declare const DEFAULT_STRICT_CONFIG: StrictSteeringConfig;
export declare function isStrictSteering(cfg: StrictSteeringConfig): boolean;
export interface StrictAction {
    action: string;
    confirmed?: boolean;
}
export declare function enforceStrictSteering(a: StrictAction, cfg: StrictSteeringConfig): void;
