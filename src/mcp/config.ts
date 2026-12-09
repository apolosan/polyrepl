// src/mcp/config.ts
//
// RF-NMCP-001..003: native MCP configuration chain for polyrepl.
//
// Candidate files (project first, then user; earlier file wins per server name):
//   1. <root>/.pi/mcp.json
//   2. <root>/.pi/.mcp.json
//   3. <root>/.pi/mcp-adapter.json
//   4. ~/.pi/agent/mcp.json
//   5. ~/.pi/agent/mcp-adapter.json
//   then, at the lowest precedence, Claude Code's sources (RF-CC-MCPCFG):
//   6. ~/.claude.json projects[<root>].mcpServers (local)
//   7. <root>/.mcp.json (project)
//   8. ~/.claude.json mcpServers (user)
//   then, below everything, OpenCode's sources (RF-OC-MCPCFG), `mcp.servers` (V2) or `mcp` (V1):
//   9. <root>/.opencode/opencode.json(c)  10. <root>/opencode.json(c)  11. ~/.config/opencode/opencode.json(c)
//
// pi parity: an entry without `command`, `url` or `type` is an OVERRIDE-ONLY
// entry — it mutates `enabled`/`exposure`/`directTools` of the lower-precedence
// definition with the same name instead of replacing it.
//
// Security policy (audit P-02/P-06):
//   - `${VAR}` expands in `env`/`headers` ONLY (never in command/args/cwd, so
//     expanded secrets cannot reach the journal or the process table).
//   - `!command` values are NEVER executed; they stay literal and warn.
//   - `auth`/`oauth` servers are flagged (`needsAuth`) instead of dropped, so
//     the [MCP] surface can tell the user to sign in with pi.
//   - `sse` is rejected (pi parity); `remote` is accepted as an HTTP alias
//     (parity with the removed Python helper; see ADR-0024).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export interface McpServerConfig {
  name: string;
  transport: "stdio" | "http";
  /** stdio */
  command: string | null;
  args: string[];
  env: Record<string, string>;
  cwd: string | null;
  /** http */
  url: string | null;
  headers: Record<string, string>;
  /** Per-request timeout in ms (default 60_000, pi parity). */
  timeoutMs: number;
  /** Declared to sub-LLMs (pi `directTools`/`exposure: "direct"`). */
  directTools: boolean;
  enabled: boolean;
  hidden: boolean;
  /** Server needs a sign-in the native layer cannot perform (auth/oauth). */
  needsAuth: boolean;
  /** Absolute path of the file that defined the connection fields. */
  source: string;
}

export interface McpConfigResult {
  servers: McpServerConfig[];
  warnings: string[];
}

export const MCP_CONFIG_RELATIVE_PATHS = {
  project: ["mcp.json", ".mcp.json", "mcp-adapter.json"],
  user: ["mcp.json", "mcp-adapter.json"],
} as const;

const DEFAULT_TIMEOUT_MS = 60_000;
const HTTP_TYPES = new Set(["http", "streamable-http", "remote"]);

export interface LoadMcpConfigOptions {
  projectRoot: string;
  home?: string;
  /** Injectable reader (tests). Defaults to fs.readFileSync, null on error. */
  readFile?: (filePath: string) => string | null;
  /** Injectable environment for ${VAR} expansion (tests). Defaults to process.env. */
  env?: Record<string, string | undefined>;
}

function defaultReadFile(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

/** Expand `~/` prefixes (pi parity: command, args, cwd). */
function expandHome(value: string, home: string): string {
  return value === "~" ? home : value.startsWith("~/") ? path.join(home, value.slice(2)) : value;
}

/**
 * Expand `${VAR}` in env/headers values. Unknown variables stay literal and
 * produce a warning (never silently empty — a dropped credential must be
 * visible). `!command` values are refused, not executed.
 */
function expandValue(
  value: string,
  env: Record<string, string | undefined>,
  where: string,
  warnings: string[],
): string {
  if (value.startsWith("!")) {
    warnings.push(`mcp: ${where}: !command values are not executed by polyrepl (kept literal)`);
    return value;
  }
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, name: string) => {
    const resolved = env[name];
    if (resolved === undefined) {
      warnings.push(`mcp: ${where}: environment variable ${name} is not set (kept literal)`);
      return match;
    }
    return resolved;
  });
}

function expandRecord(
  record: unknown,
  env: Record<string, string | undefined>,
  where: string,
  warnings: string[],
): Record<string, string> {
  if (!record || typeof record !== "object" || Array.isArray(record)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(record as Record<string, unknown>)) {
    out[key] = expandValue(String(value), env, `${where}.${key}`, warnings);
  }
  return out;
}

/** JSONC -> JSON: comments outside strings removed, trailing commas dropped. */
function stripJsonc(text: string): string {
  let out = "";
  let inStr = false;
  let esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inStr) {
      out += c;
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === "/" && text[i + 1] === "/") { while (i < text.length && text[i] !== "\n") i++; out += "\n"; continue; }
    if (c === "/" && text[i + 1] === "*") { i += 2; while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++; i++; continue; }
    out += c;
  }
  // shortcut: a ",}" / ",]" sequence inside a string value is also rewritten; none in MCP configs so far.
  return out.replace(/,(\s*[}\]])/g, "$1");
}

/** OpenCode `{env:VAR}` placeholders -> this loader's `${VAR}` (expanded in env/headers only). */
function fromOpenCodeEnv(record: unknown): Record<string, string> | undefined {
  if (!record || typeof record !== "object") return undefined;
  return Object.fromEntries(Object.entries(record as Record<string, unknown>).map(([k, v]) => [k, String(v).replace(/\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, "${$1}")]));
}

/** OpenCode server map (V2 `mcp.servers`, V1 `mcp`) -> this loader's entry shape. */
function openCodeServers(parsed: unknown): Record<string, unknown> | undefined {
  const mcp = (parsed as { mcp?: Record<string, unknown> } | null | undefined)?.mcp;
  if (!mcp || typeof mcp !== "object") return undefined;
  const map = (mcp.servers && typeof mcp.servers === "object" ? mcp.servers : mcp) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(map)) {
    const v = value as Record<string, unknown> | null;
    if (!v || typeof v !== "object" || (v.type !== "local" && v.type !== "remote")) continue;
    const enabled = v.disabled !== true && v.enabled !== false;
    if (v.type === "remote") {
      out[name] = { type: "remote", url: v.url, headers: fromOpenCodeEnv(v.headers), enabled };
      continue;
    }
    const cmd = Array.isArray(v.command) ? v.command.map(String) : typeof v.command === "string" ? [v.command] : [];
    out[name] = { command: cmd[0], args: cmd.slice(1), env: fromOpenCodeEnv(v.environment), cwd: v.cwd, enabled };
  }
  return out;
}

function isOverrideOnly(raw: Record<string, unknown>): boolean {
  return raw.command === undefined && raw.url === undefined && raw.type === undefined;
}

/** Normalize one full entry into an McpServerConfig (null = rejected). */
function normalizeEntry(
  name: string,
  raw: Record<string, unknown>,
  source: string,
  home: string,
  projectRoot: string,
  env: Record<string, string | undefined>,
  warnings: string[],
): McpServerConfig | null {
  const type = typeof raw.type === "string" ? raw.type : undefined;
  if (type === "sse") {
    warnings.push(`mcp: ${source}: server "${name}" uses the legacy sse transport (rejected; use streamable HTTP)`);
    return null;
  }
  const url = typeof raw.url === "string" && raw.url.length > 0 ? raw.url : null;
  const command = typeof raw.command === "string" && raw.command.length > 0 ? expandHome(raw.command, home) : null;
  const transport: "stdio" | "http" = url !== null || (type !== undefined && HTTP_TYPES.has(type)) ? "http" : "stdio";

  if (transport === "stdio" && command === null) {
    warnings.push(`mcp: ${source}: server "${name}" has no command and no url (skipped)`);
    return null;
  }
  if (transport === "http" && url === null) {
    warnings.push(`mcp: ${source}: server "${name}" declares type "${type}" without a url (skipped)`);
    return null;
  }

  const argsRaw = Array.isArray(raw.args) ? raw.args : [];
  const args = argsRaw.map((a) => expandHome(String(a), home));
  const cwdRaw = typeof raw.cwd === "string" && raw.cwd.length > 0 ? expandHome(raw.cwd, home) : null;
  const cwd = cwdRaw === null ? null : path.isAbsolute(cwdRaw) ? cwdRaw : path.resolve(projectRoot, cwdRaw);

  const timeoutRaw = typeof raw.timeout === "number" && Number.isFinite(raw.timeout) && raw.timeout > 0 ? raw.timeout : null;
  const exposure = typeof raw.exposure === "string" ? raw.exposure : undefined;
  const directTools = raw.directTools === true || exposure === "direct";
  const hidden = exposure === "hidden";
  const needsAuth = raw.auth !== undefined || raw.oauth !== undefined;

  return {
    name,
    transport,
    command,
    args,
    env: expandRecord(raw.env, env, `${name}.env`, warnings),
    cwd,
    url,
    headers: expandRecord(raw.headers, env, `${name}.headers`, warnings),
    timeoutMs: timeoutRaw === null ? DEFAULT_TIMEOUT_MS : Math.round(timeoutRaw * 1000),
    directTools,
    enabled: raw.enabled !== false,
    hidden,
    needsAuth,
    source,
  };
}

/**
 * Load and merge every configured MCP server.
 *
 * Merge algorithm: iterate candidates from LOWEST to HIGHEST precedence.
 * Full entries replace the accumulated definition; override-only entries
 * mutate `enabled`/`exposure`/`directTools` of the accumulated definition
 * (pi parity). A final HIGHER-precedence full entry always wins.
 */
export function loadMcpConfig(opts: LoadMcpConfigOptions): McpConfigResult {
  const projectRoot = opts.projectRoot;
  const home = opts.home ?? os.homedir();
  const readFile = opts.readFile ?? defaultReadFile;
  const env = opts.env ?? (process.env as Record<string, string | undefined>);
  const warnings: string[] = [];

  const candidates: string[] = [
    ...MCP_CONFIG_RELATIVE_PATHS.project.map((rel) => path.join(projectRoot, ".pi", rel)),
    ...MCP_CONFIG_RELATIVE_PATHS.user.map((rel) => path.join(home, ".pi", "agent", rel)),
  ];

  // RF-CC-MCPCFG-01..05: the MCP servers configured for Claude Code are visible in BOTH hosts
  // (a server set up in one agent is usable from polyrepl in the other), at the LOWEST
  // precedence, in Claude Code's own order: user < project (.mcp.json) < local (per project).
  const parseJson = (filePath: string): unknown => {
    const text = readFile(filePath);
    if (text === null) return undefined;
    try {
      return JSON.parse(text);
    } catch {
      warnings.push(`mcp: ${filePath}: malformed JSON (skipped)`);
      return undefined;
    }
  };
  const mcpServersOf = (parsed: unknown): unknown => (parsed as { mcpServers?: unknown } | null | undefined)?.mcpServers;
  const claudeUserFile = path.join(home, ".claude.json");
  const claudeUser = parseJson(claudeUserFile) as { projects?: Record<string, unknown> } | undefined;
  // RF-OC-MCPCFG-01..06: OpenCode's servers sit below every other source (global < project < .opencode/).
  const parseJsonc = (filePath: string): unknown => {
    const text = readFile(filePath);
    if (text === null) return undefined;
    try {
      return JSON.parse(stripJsonc(text));
    } catch {
      warnings.push(`mcp: ${filePath}: malformed JSON (skipped)`);
      return undefined;
    }
  };
  const openCodeDir = path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "opencode");
  const openCodeFiles = [openCodeDir, projectRoot, path.join(projectRoot, ".opencode")]
    .flatMap((dir) => ["opencode.json", "opencode.jsonc"].map((f) => path.join(dir, f)));
  const sources: Array<{ filePath: string; servers: unknown }> = [
    ...openCodeFiles.map((filePath) => ({ filePath, servers: openCodeServers(parseJsonc(filePath)) })),
    { filePath: claudeUserFile, servers: mcpServersOf(claudeUser) },
    { filePath: path.join(projectRoot, ".mcp.json"), servers: mcpServersOf(parseJson(path.join(projectRoot, ".mcp.json"))) },
    { filePath: `${claudeUserFile}#projects`, servers: mcpServersOf(claudeUser?.projects?.[projectRoot]) },
    // Lowest precedence first (reverse of the candidate list).
    ...[...candidates].reverse().map((filePath) => ({ filePath, servers: mcpServersOf(parseJson(filePath)) })),
  ];

  const byName = new Map<string, McpServerConfig>();
  for (const { filePath, servers } of sources) {
    if (!servers || typeof servers !== "object" || Array.isArray(servers)) continue;

    for (const [name, value] of Object.entries(servers as Record<string, unknown>)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        warnings.push(`mcp: ${filePath}: server "${name}" has an invalid definition (skipped)`);
        continue;
      }
      const raw = value as Record<string, unknown>;
      if (isOverrideOnly(raw)) {
        const base = byName.get(name);
        if (!base) continue; // nothing to override
        if (raw.enabled !== undefined) base.enabled = raw.enabled !== false;
        if (raw.directTools !== undefined) base.directTools = raw.directTools === true;
        if (raw.exposure !== undefined) {
          const exposure = String(raw.exposure);
          base.directTools = base.directTools || exposure === "direct";
          base.hidden = exposure === "hidden";
        }
        continue;
      }
      const normalized = normalizeEntry(name, raw, filePath, home, projectRoot, env, warnings);
      // RF-CC-MCPCFG-05: never re-import polyrepl's own Claude Code server into its MCP layer.
      if (normalized && normalized.args.some((a) => /claude[\\/]server-main\.js$/.test(a))) continue;
      if (normalized) byName.set(name, normalized);
    }
  }

  const servers = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { servers, warnings };
}
