// src/clm/provider.ts
//
// RF-CLMP-01..15: single-owner resolution for the CLM domain.
//
// The CLM domain (the `live_context*` tools, the live mirror, the steering hooks)
// has exactly ONE owner per session: polyrepl's own CLM, or the external
// `pi-clm` extension. When pi-clm is ACTIVE, polyrepl yields the WHOLE
// subsystem — keeping its `live_context*` tools makes the pi loader report a
// fatal conflict ("Tool \"live_context_annotate\" conflicts with ...") and the
// CLI exits 1 before any session starts.
//
// Patterns (AGENTS.md §13): Strategy/Adapter (one decision, one interface) +
// Chain of Responsibility (precedence: env override -> static detection ->
// persisted flag -> default) + Guard (the subsystem stays inert when the owner
// is not polyrepl).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { readClmFlagRaw } from "./clm-flag.js";

/** Which implementation owns the CLM domain in this session. */
export type ClmOwner = "polyrepl" | "pi-clm";

/** Which rule produced the decision. */
export type ClmProviderSource =
  | "env-override"
  | "host-claude-code"
  | "host-opencode"
  | "detected-tool-registration"
  | "detected-pi-clm"
  | "default";

/**
 * The tool names that define the CLM capability. Whoever registers them owns the
 * domain — the detection is CAPABILITY-based, not identity-based, so a fork of
 * pi-clm under any name is recognized too.
 */
const CLM_TOOL_NAMES = ["live_context", "live_context_annotate", "live_context_recall"] as const;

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
 * RF-CLM-DETECT-02: normalize before identity matching. Pi identifies an npm
 * package by NAME: a trailing `@version` is not part of the identity
 * (`npm:@lolipopshock/pi-clm@1.2.3`). Query/hash suffixes and `.git` are ignored.
 * A spec naming polyrepl is never matched.
 */
function matchesPiClmSpec(spec: string): boolean {
  const raw = String(spec ?? "").trim().toLowerCase();
  if (raw === "") return false;
  if (raw.includes("polyrepl")) return false;
  let normalized = raw
    .replace(/^(npm|git|file):/, "")
    .replace(/[?#].*$/, "")
    .replace(/\.git$/, "");
  // A version suffix lives in the LAST path segment. An `@` before the last
  // separator belongs to a directory (`@scope`, `foo@bar`) and must be kept.
  const lastSlash = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  const versionAt = normalized.lastIndexOf("@");
  if (versionAt > lastSlash && versionAt < normalized.length - 1) {
    normalized = normalized.slice(0, versionAt);
  }
  if (normalized === "pi-clm" || normalized === "@lolipopshock/pi-clm") return true;
  const base = normalized.split(/[\\/]/).pop() ?? "";
  return base === "pi-clm";
}

/**
 * Is pi-clm PRESENT in this pi installation?
 *
 * RF-CLMP-D2 (user instruction, 2026-10-25): the decision keys on INSTALLATION,
 * not on "currently loaded". A pi-clm that is filtered, force-excluded or merely
 * present on disk is still installed — polyrepl's CLM stays OFF in that case, so
 * polyrepl can never activate its own CLM while pi-clm exists.
 *
 * Every signal counts:
 *  - `packages[]` in the global/project settings — string form AND object form
 *    (the object form only filters WHICH resources load, per Pi.md "packages";
 *    the package itself is still installed);
 *  - `extensions[]` entries pointing at pi-clm;
 *  - a pi-clm path in `process.argv` (CLI extension);
 *  - a pi-clm package directory under the agent or project package dir.
 */
function detectInstalledPiClm(input: ClmProviderInput): string[] {
  const signals: string[] = [];
  const packages = Array.isArray(input.packages) ? input.packages : [];
  for (const entry of packages) {
    const spec =
      typeof entry === "string"
        ? entry
        : entry && typeof entry === "object" && typeof (entry as { source?: unknown }).source === "string"
          ? (entry as { source: string }).source
          : "";
    if (spec !== "" && matchesPiClmSpec(spec)) signals.push(`settings packages[] (${spec})`);
  }
  const extensions = Array.isArray(input.extensions) ? input.extensions : [];
  for (const entry of extensions) {
    if (matchesPiClmSpec(entry)) signals.push(`settings extensions[] (${entry})`);
  }
  for (const arg of input.argv ?? []) {
    if (matchesPiClmSpec(arg)) signals.push(`command line (${arg})`);
  }
  for (const name of input.installedPackageNames ?? []) {
    if (matchesPiClmSpec(name)) signals.push(`installed package (${name})`);
  }
  return signals;
}

function resolution(
  owner: ClmOwner,
  source: ClmProviderSource,
  reason: string,
  persistedFlag: "off" | "on" | "debug",
): ClmProviderResolution {
  return {
    owner,
    reason,
    source,
    polyreplClmActive: owner === "polyrepl" && persistedFlag !== "off",
    piClmActive: owner === "pi-clm",
    persistedFlag,
  };
}

/**
 * Pure decision function — no I/O, fully unit-testable.
 *
 * Precedence: env override -> static detection -> persisted flag -> default.
 * Golden rule: `owner === "pi-clm"` ⇒ `polyreplClmActive === false`, whatever the
 * persisted flag says.
 */
export function resolveClmProvider(input: ClmProviderInput): ClmProviderResolution {
  const flag = input.persistedFlag ?? "on";
  // RF-CC-CLM-OWN-01: pi-clm is a pi extension and cannot load in Claude Code, so there
  // polyrepl always owns the domain (its own live_context* tools are not a foreign claim).
  if (input.env?.POLYREPL_HOST === "claude-code") {
    return resolution("polyrepl", "host-claude-code", "Claude Code host — pi-clm cannot load here; polyrepl owns CLM", flag);
  }
  // RF-OC-CLM-OWN-01: same rule inside the OpenCode server.
  if (input.env?.POLYREPL_HOST === "opencode") {
    return resolution("polyrepl", "host-opencode", "OpenCode host — pi-clm cannot load here; polyrepl owns CLM", flag);
  }
  const override = (input.env?.POLYREPL_CLM_PROVIDER ?? "auto").trim().toLowerCase();
  if (override === "pi-clm") {
    return resolution(
      "pi-clm",
      "env-override",
      "POLYREPL_CLM_PROVIDER=pi-clm — the CLM domain is delegated",
      flag,
    );
  }
  // Dynamic signal: another extension already registered a CLM tool (a fork
  // under any name). Checked before the installation scan so the reason is
  // precise, but the outcome is the same.
  const claimed = (input.registeredToolNames ?? []).some((n) =>
    (CLM_TOOL_NAMES as readonly string[]).includes(n),
  );
  if (claimed) {
    return resolution(
      "pi-clm",
      "detected-tool-registration",
      "another extension already registered the CLM tools — polyrepl yields the domain",
      flag,
    );
  }
  if (input.settingsMalformed === true) {
    return resolution(
      "pi-clm",
      "detected-pi-clm",
      "settings could not be read — failing closed (polyrepl CLM stays off)",
      flag,
    );
  }
  // RF-CLMP-D2: pi-clm INSTALLED => polyrepl's CLM is disabled. The
  // `POLYREPL_CLM_PROVIDER=polyrepl` override is recorded but cannot re-enable
  // polyrepl's CLM while pi-clm exists.
  const installed = detectInstalledPiClm(input);
  if (installed.length > 0) {
    const overrideNote =
      override === "polyrepl"
        ? " (POLYREPL_CLM_PROVIDER=polyrepl was requested but pi-clm is installed — polyrepl's CLM stays off)"
        : "";
    return resolution(
      "pi-clm",
      "detected-pi-clm",
      `pi-clm is installed — polyrepl's CLM is disabled [${installed.join("; ")}]${overrideNote}`,
      flag,
    );
  }
  return resolution(
    "polyrepl",
    "default",
    flag === "on"
      ? "polyrepl CLM is the default provider"
      : `polyrepl CLM disabled by the persisted flag (${flag})`,
    flag,
  );
}

interface ClmDetection {
  packages: unknown[];
  extensions: string[];
  installedPackageNames: string[];
  settingsMalformed: boolean;
  /** RF-CLM-DETECT-06: `-e <spec>` is an installation signal in production. */
  argv: readonly string[];
}

function resolveAgentDir(): string {
  const explicit = process.env.PI_CODING_AGENT_DIR;
  if (typeof explicit === "string" && explicit.trim() !== "") {
    return explicit.startsWith("~") ? path.join(os.homedir(), explicit.slice(1)) : explicit;
  }
  return path.join(os.homedir(), ".pi", "agent");
}

function readSettingsFile(file: string): { value?: { packages: unknown[]; extensions: string[] }; malformed: boolean } {
  try {
    if (!fs.existsSync(file)) return { malformed: false };
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { malformed: true };
    const obj = parsed as { packages?: unknown; extensions?: unknown };
    const packages = Array.isArray(obj.packages) ? obj.packages : [];
    const extensions = Array.isArray(obj.extensions)
      ? obj.extensions.filter((e): e is string => typeof e === "string")
      : [];
    return { value: { packages, extensions }, malformed: false };
  } catch {
    return { malformed: true };
  }
}

function listInstalledPackageNames(agentDir: string): string[] {
  const names: string[] = [];
  const scan = (dir: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith("@")) {
        scan(path.join(dir, entry.name));
        continue;
      }
      try {
        const pkg = JSON.parse(
          fs.readFileSync(path.join(dir, entry.name, "package.json"), "utf8"),
        ) as { name?: unknown };
        if (typeof pkg.name === "string") names.push(pkg.name);
      } catch {
        /* not a package directory */
      }
    }
  };
  scan(path.join(agentDir, "npm", "node_modules"));
  // Pi.md: project-scoped npm packages install under .pi/npm/ (project root).
  scan(path.join(process.cwd(), ".pi", "npm", "node_modules"));
  try {
    for (const entry of fs.readdirSync(path.join(agentDir, "extensions"), { withFileTypes: true })) {
      if (entry.isDirectory()) names.push(entry.name);
    }
  } catch {
    /* no extensions directory */
  }
  return names;
}

let cachedDetection: ClmDetection | undefined;

/** Drop the memoized detection (tests; also re-resolved on extension reload). */
export function resetClmProviderCacheForTests(): void {
  cachedDetection = undefined;
}

function computeDetection(argv: readonly string[] = process.argv): ClmDetection {
  const agentDir = resolveAgentDir();
  const globalSettings = readSettingsFile(path.join(agentDir, "settings.json"));
  const projectSettings = readSettingsFile(path.join(process.cwd(), ".pi", "settings.json"));
  return {
    packages: [...(globalSettings.value?.packages ?? []), ...(projectSettings.value?.packages ?? [])],
    extensions: [...(globalSettings.value?.extensions ?? []), ...(projectSettings.value?.extensions ?? [])],
    installedPackageNames: listInstalledPackageNames(agentDir),
    settingsMalformed: globalSettings.malformed || projectSettings.malformed,
    argv,
  };
}

/**
 * The decision for the CURRENT session, once it has been taken against the live
 * registry. Before that (e.g. a command issued before the first turn) the static
 * detection is used.
 */
let sessionResolution: ClmProviderResolution | undefined;

/** Publish the session decision (called by the extension's session_start hook). */
export function setSessionClmProvider(resolution: ClmProviderResolution): void {
  sessionResolution = resolution;
}

/** The session decision when known, else the static detection. */
export function currentClmProvider(projectRoot?: string): ClmProviderResolution {
  return sessionResolution ?? detectClmProvider(projectRoot);
}

/**
 * I/O boundary — settings files + agent-dir scan. Static detection is memoized;
 * the persisted flag is read FRESH from the same root the command writes to
 * (RF-CLM-FLAG-ROOT-01). `legacyRoot` is the pre-correction read root, honored
 * for one release as a seed.
 */
export function detectClmProvider(
  projectRoot?: string,
  argv?: readonly string[],
  legacyRoot?: string,
): ClmProviderResolution {
  return detectClmProviderWithRegistry([], projectRoot, argv, legacyRoot);
}

/**
 * The dynamic decision: the live tool registry is the authoritative signal.
 * Called at `session_start`, when every other extension has already registered
 * its tools.
 */
export function detectClmProviderWithRegistry(
  registeredToolNames: readonly string[],
  projectRoot?: string,
  argv?: readonly string[],
  legacyRoot?: string,
): ClmProviderResolution {
  const detection = cachedDetection ?? (cachedDetection = computeDetection(argv ?? process.argv));
  return resolveClmProvider({
    env: process.env,
    packages: detection.packages,
    extensions: detection.extensions,
    installedPackageNames: detection.installedPackageNames,
    settingsMalformed: detection.settingsMalformed,
    argv: detection.argv,
    persistedFlag: readClmFlagRaw(projectRoot, legacyRoot),
    registeredToolNames,
  });
}
