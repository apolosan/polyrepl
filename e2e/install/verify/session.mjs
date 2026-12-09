// Loads a real pi agent session against an ALREADY INSTALLED polyrepl package and exposes
// the polyrepl tool. Used by pi.mjs; the SDK comes from the globally installed pi CLI.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const CWD = process.env.POLYREPL_E2E_CWD ?? process.cwd();
export const AGENT_DIR = `${process.env.HOME}/.pi/agent`;

// The pi package exposes no CommonJS entry (exports["."].import only), so resolve the ESM
// entry from its manifest instead of require.resolve.
export async function loadSdk() {
  const root = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
  const pkgDir = join(root, "@earendil-works/pi-coding-agent");
  const manifest = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
  const dot = manifest.exports?.["."];
  const rel = (typeof dot === "string" ? dot : dot?.import) ?? manifest.main ?? "dist/index.js";
  return import(pathToFileURL(join(pkgDir, rel)).href);
}

// Disk-backed settings: the package `pi install` recorded must be discovered, so an
// in-memory manager (empty settings) would hide the installed extension.
export async function openSession(sdk) {
  const settingsManager = sdk.SettingsManager.create(CWD, AGENT_DIR);
  const loader = new sdk.DefaultResourceLoader({ cwd: CWD, agentDir: AGENT_DIR, settingsManager });
  await loader.reload();
  const { session } = await sdk.createAgentSession({
    cwd: CWD,
    agentDir: AGENT_DIR,
    settingsManager,
    sessionManager: sdk.SessionManager.inMemory(),
    resourceLoader: loader,
    sessionStartEvent: { type: "session_start", reason: "new" },
  });
  return { session, loader };
}

export function diagnostics(loader) {
  let extensions = [];
  try {
    extensions = (loader.getExtensions?.() ?? []).map((e) => e?.path ?? e?.name ?? String(e));
  } catch (error) {
    extensions = [`<getExtensions failed: ${error.message}>`];
  }
  return `extensions=${JSON.stringify(extensions)}`;
}

export function textOf(result) {
  return (result?.content ?? []).map((c) => c.text ?? "").join("\n");
}

// The public tool surface of a session exposes definitions, not executables: the pi agent
// loop invokes tools internally. For the E2E we need the registered definition's execute.
export function toolDefinition(session, name) {
  const definition = session.getToolDefinition?.(name);
  if (definition) return definition;
  const found = session.getAllTools().find((t) => t.name === name);
  if (!found) throw new Error(`tool ${name} not exposed by the session (${diagnostics(session && session.__loader)})`);
  return found;
}

export function toolExecutable(session, name) {
  const definition = toolDefinition(session, name);
  const execute = definition.execute ?? definition.definition?.execute ?? definition.handler;
  if (typeof execute !== "function") {
    throw new Error(`tool ${name} has no executable (keys: ${Object.keys(definition).join(", ")})`);
  }
  return (callId, params) => execute(callId, params, undefined, undefined, undefined);
}
