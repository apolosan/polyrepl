/** Which implementation owns the CLM domain in this session. */
export type ClmOwner = "polyrepl" | "pi-clm";
/** Which rule produced the decision. */
export type ClmProviderSource = "env-override" | "host-claude-code" | "host-opencode" | "detected-tool-registration" | "detected-pi-clm" | "default";
export interface ClmProviderResolution {
    /** Which implementation owns the CLM domain. */
    readonly owner: ClmOwner;
    /** Human-readable justification — surfaced in the panel and in logs. */
    readonly reason: string;
    /** Which rule produced the decision. */
    readonly source: ClmProviderSource;
    /** True only when polyrepl's own CLM must run. */
    readonly polyreplClmActive: boolean;
    /** True when pi-clm owns the domain. */
    readonly piClmActive: boolean;
    /** The persisted `/polyrepl clm` flag, when one was present. */
    readonly persistedFlag: "off" | "on" | "debug";
}
export interface ClmProviderInput {
    readonly env?: Readonly<Record<string, string | undefined>>;
    /** `packages[]` entries from the global + project settings (objects are filtered). */
    readonly packages?: readonly unknown[];
    /** `extensions[]` entries from the global + project settings. */
    readonly extensions?: readonly string[];
    readonly argv?: readonly string[];
    /** Installed package names found under the agent directory. */
    readonly installedPackageNames?: readonly string[];
    readonly persistedFlag?: "off" | "on" | "debug";
    /** True when a settings file exists but could not be parsed. */
    readonly settingsMalformed?: boolean;
    /**
     * Tool names already registered in the host when the decision is taken (the
     * LIVE registry). Any CLM capability name present here belongs to another
     * extension — the dynamic, identity-agnostic signal.
     */
    readonly registeredToolNames?: readonly string[];
}
/**
 * Pure decision function — no I/O, fully unit-testable.
 *
 * Precedence: env override -> static detection -> persisted flag -> default.
 * Golden rule: `owner === "pi-clm"` ⇒ `polyreplClmActive === false`, whatever the
 * persisted flag says.
 */
export declare function resolveClmProvider(input: ClmProviderInput): ClmProviderResolution;
/** Drop the memoized detection (tests; also re-resolved on extension reload). */
export declare function resetClmProviderCacheForTests(): void;
/** Publish the session decision (called by the extension's session_start hook). */
export declare function setSessionClmProvider(resolution: ClmProviderResolution): void;
/** The session decision when known, else the static detection. */
export declare function currentClmProvider(projectRoot?: string): ClmProviderResolution;
/**
 * I/O boundary — settings files + agent-dir scan. Static detection is memoized;
 * the persisted flag is read FRESH from the same root the command writes to
 * (RF-CLM-FLAG-ROOT-01). `legacyRoot` is the pre-correction read root, honored
 * for one release as a seed.
 */
export declare function detectClmProvider(projectRoot?: string, argv?: readonly string[], legacyRoot?: string): ClmProviderResolution;
/**
 * The dynamic decision: the live tool registry is the authoritative signal.
 * Called at `session_start`, when every other extension has already registered
 * its tools.
 */
export declare function detectClmProviderWithRegistry(registeredToolNames: readonly string[], projectRoot?: string, argv?: readonly string[], legacyRoot?: string): ClmProviderResolution;
