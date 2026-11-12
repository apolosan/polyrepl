// src/repl/agent-state.ts
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
// RF-AGENT-STATE-01..08: canonical AGENT_STATE schema + adapter surface
// (legacy detection, migration, multi-backend round-trip).
// Plan reference: docs/GENERAL_FIX_PLAN.md §3.1 (Memento + Adapter).
import * as fs from "node:fs/promises";

export const AGENT_STATE_VERSION = 1 as const;
export const AGENT_STATE_BACKENDS = ["lua", "python", "js", "julia", "lisp", "shell"] as const;
export type AgentStateBackend = (typeof AGENT_STATE_BACKENDS)[number];

export interface AgentStateDocument {
  version: typeof AGENT_STATE_VERSION;
  backend: AgentStateBackend;
  created_at: string;
  data: Record<string, unknown>;
}

export interface TypeTaggedValue<T extends string = string> {
  __type: T;
  [key: string]: unknown;
}

/** Build a type-tagged wrapper for a non-JSON value. */
export function typeTag<T extends string>(
  type: T,
  payload: Record<string, unknown> = {},
): TypeTaggedValue<T> {
  return { __type: type, ...payload } as TypeTaggedValue<T>;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isBackend(v: unknown): v is AgentStateBackend {
  return typeof v === "string" && (AGENT_STATE_BACKENDS as readonly string[]).indexOf(v) >= 0;
}

async function isLegacyFormatOnDisk(target: string): Promise<boolean> {
  try {
    const handle = await fs.open(target, "r");
    try {
      const buf = Buffer.alloc(64);
      const result = await handle.read(buf, 0, 64, 0);
      const head = buf.subarray(0, result.bytesRead).toString("utf8");
      return isLegacyFormat(head);
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
}

/** Persist the canonical document atomically (tmp + rename). */
export async function writeCanonical(
  target: string,
  doc: AgentStateDocument,
): Promise<void> {
  if (await isLegacyFormatOnDisk(target)) {
    throw new Error(
      "agent-state: refusing to overwrite legacy dump at " + target +
        "; call migrateLegacyToCanonical first",
    );
  }
  const json = JSON.stringify(doc, null, 2);
  const tmp = target + ".tmp";
  await fs.writeFile(tmp, json, "utf8");
  await fs.rename(tmp, target);
}

/** Read + validate the canonical document. */
export async function readCanonical(target: string): Promise<AgentStateDocument> {
  const raw = await fs.readFile(target, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error("agent-state: invalid JSON in " + target + ": " + message);
  }
  if (!isObject(parsed)) {
    throw new Error("agent-state: document root must be an object in " + target);
  }
  if (parsed.version !== AGENT_STATE_VERSION) {
    throw new Error(
      "agent-state: unsupported document version " + JSON.stringify(parsed.version) +
        " (expected " + AGENT_STATE_VERSION + ")",
    );
  }
  if (!isBackend(parsed.backend)) {
    throw new Error(
      "agent-state: invalid backend " + JSON.stringify(parsed.backend) + " in " + target,
    );
  }
  if (typeof parsed.created_at !== "string") {
    throw new Error("agent-state: created_at must be an ISO 8601 string in " + target);
  }
  if (!isObject(parsed.data)) {
    throw new Error("agent-state: data must be an object in " + target);
  }
  return parsed as unknown as AgentStateDocument;
}

/**
 * RF-XLANG-04: cross-format shared-state reader. The canonical exchange file
 * `.agent/snapshots/agent_state.json` may be either a raw `{key:value}` map
 * (what shell, lua, python, js backends emit) or a wrapped document
 * (`{version, backend, created_at, data: {key:value}}` — what julia/sbcl emit
 * after the cross-REPL merge). Returns a unified `AgentStateDocument` whose
 * `data` field is the merged key map regardless of source format.
 *
 * Missing file → empty document (matches the long-standing bridge behavior
 * where the first turn after a cold start initializes the state).
 * Corrupt file → returns an empty document (fail-safe; raw readers across
 * the other backends already swallow JSON.parse errors and fall through).
 *
 * NOTE: this helper does NOT enforce schema integrity (version/backend checks
 * are skipped) because the raw-shape path is a legitimate on-disk format. If
 * the strict schema check is required, callers should use `readCanonical`
 * directly on a known-canonical file.
 */
export async function readShared(target: string): Promise<AgentStateDocument> {
  let raw: string;
  try {
    raw = await fs.readFile(target, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return { version: AGENT_STATE_VERSION, backend: "shell", created_at: new Date(0).toISOString(), data: {} };
    }
    throw err;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Fail-safe: corrupt JSON must not break the turn. The shell/lua/python/js
    // backends all skip-and-continue on parse errors; we mirror that here so
    // Julia and SBCL bridges stay compatible with the same wire format.
    return { version: AGENT_STATE_VERSION, backend: "shell", created_at: new Date(0).toISOString(), data: {} };
  }
  if (!isObject(parsed)) {
    return { version: AGENT_STATE_VERSION, backend: "shell", created_at: new Date(0).toISOString(), data: {} };
  }
  // Wrapper detection: all four canonical fields present and well-typed.
  const looksWrapped =
    parsed.version === AGENT_STATE_VERSION &&
    typeof parsed.backend === "string" &&
    typeof parsed.created_at === "string" &&
    isObject(parsed.data);
  if (looksWrapped) {
    return parsed as unknown as AgentStateDocument;
  }
  // Raw shape: top-level is the data map. Tag the document with a neutral
  // backend so the consumer can tell it was inherited (a Julia/SBCL writer
  // re-emitting this file will overwrite the backend tag with its own).
  return {
    version: AGENT_STATE_VERSION,
    backend: "shell",
    created_at: new Date(0).toISOString(),
    data: parsed as Record<string, unknown>,
  };
}

/** RF-AGENT-STATE-04: detect legacy Lua-style `AGENT_STATE={...}` dumps. */
export function isLegacyFormat(raw: string): boolean {
  if (typeof raw !== "string" || raw.length === 0) return false;
  const leading = raw.replace(/^\s+/, "");
  return leading.indexOf("AGENT_STATE=") === 0;
}

/** RF-AGENT-STATE-05: parse legacy `AGENT_STATE={k=v,list={...}}` dump. */
export function parseLegacyDump(raw: string): Record<string, unknown> {
  if (!isLegacyFormat(raw)) return {};
  // Strip "AGENT_STATE=" prefix
  let body = raw.replace(/^\s*AGENT_STATE\s*=/, "").trim();
  // Strip outer braces if present
  if (body.charAt(0) === "{" && body.charAt(body.length - 1) === "}") {
    body = body.slice(1, -1);
  }
  const result: Record<string, unknown> = {};
  let i = 0;
  while (i < body.length) {
    // Skip leading whitespace and commas between pairs
    while (i < body.length && /[\s,]/.test(body.charAt(i))) i++;
    if (i >= body.length) break;
    const ch = body.charAt(i);
    if (ch === "}") break;
    // Read key (may be quoted: "x" or unquoted: x)
    const keyStart = i;
    let keyEnd = i;
    if (ch === '"') {
      keyEnd++;
      while (keyEnd < body.length && body.charAt(keyEnd) !== '"') keyEnd++;
      i = keyEnd + 1; // skip closing quote
    } else {
      while (keyEnd < body.length && body.charAt(keyEnd) !== "=") keyEnd++;
      i = keyEnd;
    }
    let key = body.slice(keyStart, keyEnd).trim();
    if (key.charAt(0) === '"' && key.charAt(key.length - 1) === '"') {
      key = key.slice(1, -1);
    }
    // Skip '='
    if (i >= body.length || body.charAt(i) !== "=") break;
    i++;
    if (i >= body.length) break;
    const vch = body.charAt(i);
    if (vch === '"') {
      i++;
      const valStart = i;
      while (i < body.length && body.charAt(i) !== '"') i++;
      result[key] = body.slice(valStart, i);
      if (i < body.length) i++; // skip closing quote
    } else if (vch === "{") {
      i++;
      const arr: unknown[] = [];
      while (i < body.length && body.charAt(i) !== "}") {
        while (i < body.length && /[\s,]/.test(body.charAt(i))) i++;
        if (i >= body.length || body.charAt(i) === "}") break;
        const v = body.charAt(i);
        const n = Number(v);
        if (!Number.isNaN(n)) arr.push(n);
        i++;
      }
      if (i < body.length) i++;
      result[key] = arr;
    } else if (/[0-9.\-]/.test(vch)) {
      const valStart = i;
      while (i < body.length && /[0-9.\-]/.test(body.charAt(i))) i++;
      const num = Number(body.slice(valStart, i));
      if (!Number.isNaN(num)) result[key] = num;
    } else {
      i++;
    }
  }
  return result;
}

/** RF-AGENT-STATE-06: migrate a legacy dump to canonical format in place. */
export async function migrateLegacyToCanonical(
  target: string,
  backend: AgentStateBackend,
): Promise<AgentStateBackend> {
  const raw = await fs.readFile(target, "utf8");
  if (!isLegacyFormat(raw)) return backend;
  const data = parseLegacyDump(raw);
  const doc: AgentStateDocument = {
    version: AGENT_STATE_VERSION,
    backend,
    created_at: new Date().toISOString(),
    data,
  };
  // Rename legacy → .bak so the writeCanonical safety check does not block migration.
  const bak = target + ".bak";
  try { await fs.rename(target, bak); } catch { /* missing file ok */ }
  await writeCanonical(target, doc);
  return backend;
}
