// src/repl/context-store.ts — RF-207/208/209 mnemonic AGENT_STATE context registry.
//
// Design patterns:
//   - Repository (key -> compact entry map over the AGENT_STATE object)
//   - Pure Function (each transform is string-in/string-out, unit-testable)
//   - Strategy (kind taxonomy for `ContextKind`)
//   - Builder (mnemonic key generation re-uses the state.suggest_key contract)
//
// Contract:
//   - Every polyrepl execute MUST register its execution context under a
//     mnemonic key (RF-207). The key reflects the INTENT of the action.
//   - When a similar mnemonic key already exists (semantic topic overlap),
//     the existing entry is UPDATED in place (RF-208). No duplicates.
//   - The stored form is a COMPACT preview + body hash + meta (RF-209). The
//     full body is NOT held in AGENT_STATE; callers may provide it externally
//     on recovery so the body can be reconstructed.

import * as crypto from "node:crypto";

/** Kind taxonomy for a registered action context. */
export type ContextKind =
  | "inspection"
  | "edit"
  | "test"
  | "execution"
  | "analysis"
  | "plan"
  | "register"
  | "other";

/** Full execution context (held transiently; NEVER stored in AGENT_STATE). */
export interface ContextPayload {
  /** Action category. */
  kind: ContextKind;
  /** ISO-8601 UTC timestamp of capture. */
  captured_at: string;
  /** Human-readable summary of the action. Used to derive the mnemonic key
   *  and as the basis for semantic topic matching on re-registration. */
  intent: string;
  /** Full text of what was done — elided on register (only the hash survives). */
  body: string;
  /** Optional RF id (e.g. "RF-93") — also surfaced under meta.rf for
   *  topic-match filtering. */
  rf?: string;
  /** Optional structured meta (file paths, duration, etc.). When `rf` is
   *  present, it is also mirrored here for the meta-filter. */
  meta?: Record<string, unknown>;
}

/** Compact form stored in AGENT_STATE (JSON-serializable). */
export interface CompactedContext {
  kind: ContextKind;
  captured_at: string;
  /** SHA-256 hex (16+ chars) of the original body for cross-reference + integrity. */
  body_hash: string;
  /** First N chars (preview head) so the agent can read what was done without a body lookup. */
  preview: string;
  /** Last M chars (preview tail) — captures the "where it landed" in long bodies. */
  preview_tail: string;
  /** Original body length — used to decide whether to recover externally. */
  body_length: number;
  /** Mnemonic intent — used for topic-matching (RF-208) and as a search seed. */
  intent: string;
  /** Optional structured meta preserved from the payload. */
  meta?: Record<string, unknown>;
}

/** Compact-form preview size caps (chars). */
const PREVIEW_HEAD = 200;
const PREVIEW_TAIL = 100;

/** Mnemonic key validation contract (mirrors state.suggest_key, RF-100/201). */
const KEY_MIN = 12;
/** Stopwords skipped by suggestMnemonicKey (mirrors the Lua/Python helpers). */
const STOPWORDS = new Set([
  "a", "an", "and", "or", "of", "for", "in", "on", "with", "as", "at", "by",
  "from", "that", "this", "it", "its", "is", "are", "be", "into", "via", "per",
  "to", "the", "an",
]);
/** Generic single-word denylist (mirrors state.validate_key). */
const GENERIC = new Set(["tmp", "data", "test", "fix", "key", "value", "tmp_data"]);

/** Generate a mnemonic snake_case key from an intent string + optional prefix/RF.
 *  Mirrors state.suggest_key (Lua + Python helpers) so the same key contract
 *  holds across backends. RF-201: no upper cap; pad to KEY_MIN only. */
export function suggestMnemonicKey(
  intent: string,
  prefix?: string,
  rf?: string,
): string {
  const title = String(intent ?? "");
  const p = prefix ? String(prefix).toLowerCase().replace(/[^a-z0-9]/g, "") : "";
  const r = rf ? String(rf).toLowerCase().replace(/[^a-z0-9]/g, "") : "";
  const lowered = title.toLowerCase().replace(/[^a-z0-9]+/g, " ");
  const rawWords = lowered.split(" ").filter((w) => w.length > 0);
  const significant: string[] = [];
  for (const w of rawWords) {
    if (w.length >= 3 && !STOPWORDS.has(w) && !significant.includes(w)) {
      significant.push(w);
    }
  }
  let picked: string[];
  if (significant.length >= 4) {
    picked = [significant[0]!, significant[significant.length - 2]!, significant[significant.length - 1]!];
  } else if (significant.length >= 1) {
    picked = significant.slice(0, 3);
  } else {
    picked = rawWords.slice(0, 3);
  }
  const base = picked.join("_");
  const parts: string[] = [];
  if (p) parts.push(p);
  if (r) parts.push(r);
  if (base) parts.push(base);
  let key = parts.join("_").toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
  if (key.length < KEY_MIN && picked.length < 3) {
    for (let i = picked.length; i < Math.min(3, rawWords.length); i++) {
      if (key.length >= KEY_MIN) break;
      const w = rawWords[i];
      if (w && !STOPWORDS.has(w)) key = `${key}_${w}`;
    }
  }
  if (!key.match(/^[a-z][a-z0-9_]*$/)) key = `fix_${key}`;
  if (GENERIC.has(key)) key = `${key}_context`;
  return key;
}

/** SHA-256 hex digest (16+ chars) of a UTF-8 string. */
export function hashBody(body: string): string {
  return crypto.createHash("sha256").update(body, "utf8").digest("hex").slice(0, 32);
}

/** Compact a full payload: drop body, keep preview + hash + meta + intent. */
export function compactContext(payload: ContextPayload): CompactedContext {
  const body = String(payload.body ?? "");
  // RF-208: when `rf` is provided, mirror it under meta.rf so the topic-match
  // filter can short-circuit on the same RF without scanning all intents.
  const mergedMeta: Record<string, unknown> | undefined =
    payload.rf !== undefined || payload.meta !== undefined
      ? { ...(payload.meta ?? {}), ...(payload.rf !== undefined ? { rf: payload.rf } : {}) }
      : undefined;
  const compact: CompactedContext = {
    kind: payload.kind,
    captured_at: payload.captured_at,
    body_hash: hashBody(body),
    preview: body.slice(0, PREVIEW_HEAD),
    preview_tail: body.length > PREVIEW_HEAD ? body.slice(-PREVIEW_TAIL) : "",
    body_length: body.length,
    intent: payload.intent,
    ...(mergedMeta ? { meta: mergedMeta } : {}),
  };
  return compact;
}

/** Decompress for recovery.
 *  - When `fullBody` is provided AND its hash matches the stored hash, the
 *    original payload is reconstructed with the full body.
 *  - When `fullBody` is provided but the hash mismatches, throw (corruption
 *    guard — the caller is trying to attach the wrong body to the entry).
 *  - When `fullBody` is NOT provided, the preview+preview_tail is exposed
 *    as the body so the agent still sees a meaningful summary. */
export function decompressContext(compact: CompactedContext, fullBody?: string): ContextPayload {
  const intent = compact.intent;
  if (fullBody !== undefined) {
    if (hashBody(fullBody) !== compact.body_hash) {
      throw new Error(
        `context-store: hash mismatch on decompression (expected ${compact.body_hash}, got ${hashBody(fullBody)})`,
      );
    }
    return {
      kind: compact.kind,
      captured_at: compact.captured_at,
      intent,
      body: fullBody,
      ...(compact.meta ? { meta: { ...compact.meta } } : {}),
    };
  }
  // Graceful degradation: stitch preview + tail as the recovered body.
  const stitched =
    compact.preview_tail.length > 0
      ? `${compact.preview} … [+] ${compact.body_length - compact.preview.length - compact.preview_tail.length} chars … ${compact.preview_tail}`
      : compact.preview;
  return {
    kind: compact.kind,
    captured_at: compact.captured_at,
    intent,
    body: stitched,
    ...(compact.meta ? { meta: { ...compact.meta } } : {}),
  };
}

/** Tokens for topic-overlap comparison (>=3-char alphanumeric). */
function topicTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((w) => w.length >= 3),
  );
}

/** Jaccard similarity on topic tokens. */
function topicOverlap(a: string, b: string): number {
  const A = topicTokens(a);
  const B = topicTokens(b);
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  const union = A.size + B.size - inter;
  return union === 0 ? 0 : inter / union;
}

/** Find an existing context entry whose intent overlaps the given topic.
 *  Default overlap threshold = 0.4 (Jaccard). */
export function findContextByTopic(
  state: Record<string, unknown>,
  topic: string,
  options?: { minOverlap?: number; rfTag?: string },
): { key: string; compact: CompactedContext } | null {
  const min = options?.minOverlap ?? 0.4;
  const rfFilter = options?.rfTag;
  let best: { key: string; compact: CompactedContext; score: number } | null = null;
  for (const [k, v] of Object.entries(state)) {
    if (!isCompactedContext(v)) continue;
    if (rfFilter && v.meta?.rf !== rfFilter) continue;
    const score = topicOverlap(topic, v.intent);
    if (score >= min && (best === null || score > best.score)) {
      best = { key: k, compact: v, score };
    }
  }
  return best ? { key: best.key, compact: best.compact } : null;
}

/** Type guard for a stored compact entry. */
function isCompactedContext(v: unknown): v is CompactedContext {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.kind === "string" &&
    typeof r.captured_at === "string" &&
    typeof r.body_hash === "string" &&
    typeof r.preview === "string" &&
    typeof r.body_length === "number" &&
    typeof r.intent === "string"
  );
}

/** System/reserved keys that are NEVER considered contexts and NEVER overwritten
 *  by register/iterate. RF-75 protects the "context" slot (rolling general). */
const SYSTEM_KEYS: ReadonlySet<string> = new Set([
  "AGENT_VERSION",
  "context",
  "__key_descriptions",
  "__polyrepl_last_used_language__",
  "__polyrepl_tool_active__",
]);

/** Register or update a context entry.
 *  - If a near-twin topic match exists (>= minOverlap OR same RF tag), UPDATE
 *    the existing entry in place (replace the compact form).
 *  - Otherwise CREATE a new key derived from the payload intent. */
export function registerContext(
  state: Record<string, unknown>,
  payload: ContextPayload,
  options?: { rf?: string; minOverlap?: number },
): { key: string; action: "created" | "updated" } {
  const compact = compactContext(payload);
  const rfTag = options?.rf ?? (typeof compact.meta?.rf === "string" ? (compact.meta!.rf as string) : undefined);
  const match = findContextByTopic(state, payload.intent, {
    ...(options?.minOverlap !== undefined ? { minOverlap: options.minOverlap } : {}),
    ...(rfTag ? { rfTag } : {}),
  });
  if (match !== null) {
    state[match.key] = compact;
    return { key: match.key, action: "updated" };
  }
  const key = suggestMnemonicKey(payload.intent, undefined, rfTag);
  // Defensive: never overwrite a system/reserved key — derive a fresh one with a suffix.
  let finalKey = key;
  let suffix = 2;
  while (SYSTEM_KEYS.has(finalKey) || state[finalKey] !== undefined) {
    finalKey = `${key}_${suffix}`;
    suffix += 1;
  }
  state[finalKey] = compact;
  return { key: finalKey, action: "created" };
}

/** Iterate every context entry (skips system/reserved keys).
 *  Returned entries are sorted by key for deterministic iteration. */
export function iterateContexts(
  state: Record<string, unknown>,
): Array<{ key: string; compact: CompactedContext }> {
  const out: Array<{ key: string; compact: CompactedContext }> = [];
  for (const [k, v] of Object.entries(state)) {
    if (SYSTEM_KEYS.has(k)) continue;
    if (!isCompactedContext(v)) continue;
    out.push({ key: k, compact: v });
  }
  out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return out;
}

/** Recover all context entries as full payloads.
 *  - `fullBodies` is an optional hash -> body map; when present, the original
 *    body is restored for any entry whose body_hash matches.
 *  - When absent, the preview is exposed as the body (graceful degradation). */
export function recoverAllContexts(
  state: Record<string, unknown>,
  fullBodies?: Record<string, string>,
): Array<{ key: string; payload: ContextPayload }> {
  const out: Array<{ key: string; payload: ContextPayload }> = [];
  for (const { key, compact } of iterateContexts(state)) {
    const externalBody = fullBodies?.[compact.body_hash];
    out.push({ key, payload: decompressContext(compact, externalBody) });
  }
  return out;
}



/** Heuristic derivation of an execution context from the script.
 *  - intent: first non-blank, non-comment line of the script, prefixed with "ran:".
 *  - kind: classification by content (inspection/edit/execution/analysis/test).
 *  - meta: { script_bytes, language } (callers can extend). */
export function deriveContextFromScript(
  script: string,
  meta?: { language?: "lua" | "python"; rf?: string; files?: string[]; durationMs?: number },
): { kind: ContextKind; intent: string; meta?: Record<string, unknown> } {
  const lines = String(script ?? "").split("\n");
  let firstMeaningful = "";
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    if (trimmed.startsWith("--") || trimmed.startsWith("#")) continue;
    firstMeaningful = trimmed;
    break;
  }
  // Truncate very long first lines to keep intent manageable.
  const intentRaw = firstMeaningful.length > 120 ? firstMeaningful.slice(0, 117) + "..." : firstMeaningful;
  const intent = `ran: ${intentRaw}`;

  // Heuristic kind classification.
  const lower = script.toLowerCase();
  let kind: ContextKind = "execution";
  if (/\bprint\(/.test(script) || /\bsys\.stdout/.test(lower) || /print\s*\(/.test(lower)) {
    if (/\bfs\.write|open\(.*["\']w|os\.execute/.test(lower)) kind = "edit";
    else if (/\btest|assert|expect/.test(lower)) kind = "test";
    else if (/\bfs\.read|fs\.ls|fs\.find|json\.decode/.test(lower) && !/write/.test(lower)) kind = "inspection";
    else if (/\bset_smart|state\./.test(lower)) kind = "register";
    else kind = "execution";
  } else if (/\bfs\.read_file|fs\.ls|fs\.find/.test(lower)) {
    kind = "inspection";
  } else if (/\bfs\.write|fs\.write_file|os\.execute/.test(lower)) {
    kind = "edit";
  }

  const baseMeta: Record<string, unknown> = {};
  if (meta?.language !== undefined) baseMeta.language = meta.language;
  if (meta?.files !== undefined) baseMeta.files = meta.files;
  if (meta?.durationMs !== undefined) baseMeta.durationMs = meta.durationMs;
  if (meta?.rf !== undefined) baseMeta.rf = meta.rf;
  return {
    kind,
    intent,
    ...(Object.keys(baseMeta).length > 0 ? { meta: baseMeta } : {}),
  };
}


// ---------------------------------------------------------------------------
// Lua / Python snippet builders — wire-in helpers for the polyrepl execute path
// ---------------------------------------------------------------------------

/** Serialize a JSON-compatible value into a Lua literal expression.
 *  Handles strings (with proper escape), numbers, booleans, nil, arrays, and
 *  objects. The output is a single Lua expression that can be embedded in a
 *  snippet passed to load()/loadstring(). */
function jsonToLuaLiteral(value: unknown): string {
  if (value === null || value === undefined) return "nil";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "nil";
    return String(value);
  }
  if (typeof value === "string") {
    // Lua long-bracket literal when the string contains control chars,
    // // otherwise a double-quoted string with backslash + quote.
    const needsLongBracket = value.includes("\\") || value.includes("\"") || /[\x00-\x1f]/.test(value);
    if (needsLongBracket) {
      // Pick a level of = signs that doesn't collide with the content.
      let level = 0;
      while (value.includes("]".repeat(level + 1))) level += 1;
      const open = "[".repeat(level + 1) + "=".repeat(level) + "[";
      const close = "]" + "=".repeat(level) + "]";
      return open + value + close;
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const parts = value.map((v) => jsonToLuaLiteral(v));
    return "{" + parts.join(", ") + "}";
  }
  if (typeof value === "object") {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      // Sanitize key to a valid Lua identifier (snake_case fallback).
      const safeKey = /^[k[a-zA-Z0-9_]*$/.test(k) ? k : JSON.stringify(k);
      parts.push(`${safeKey} = ${jsonToLuaLiteral(v)}`);
    }
    return "{" + parts.join(", ") + "}";
  }
  return "nil";
}

/** Build a Lua snippet that registers ONE context via state.context_register.
 *  The snippet writes the compact form under a mnemonic key derived from the
 *  intent; match-based update is performed by the Lua helper itself. */
export function buildContextRegisterSnippet(
  payload: {
    kind: ContextKind;
    intent: string;
    body: string;
    meta?: Record<string, unknown>;
  },
  options?: { rf?: string; capturedAt?: string },
): string {
  const capturedAt = options?.capturedAt ?? new Date().toISOString();
  // Build a meta literal in Lua syntax (NOT JSON). Snake_case keys pass
  // through as identifiers; other keys fall back to a quoted literal.
  const metaLiteral = jsonToLuaLiteral(payload.meta ?? {});
  return [
    "local ok, err = state.context_register({",
    `  kind = ${JSON.stringify(payload.kind)},`,
    `  intent = ${JSON.stringify(payload.intent)},`,
    `  body = ${JSON.stringify(payload.body)},`,
    `  meta = ${metaLiteral},`,
    `  rf = ${JSON.stringify(options?.rf ?? "")},`,
    `  captured_at = ${JSON.stringify(capturedAt)},`,
    "})",
    "if not ok then print('[context-store] register failed: ' .. tostring(err)) end",
    "return ok == true",
  ].join("\n");
}

/** Build a Lua snippet that recovers all contexts (base64 lines). */
export function buildContextRecoverSnippet(): string {
  return [
    "local contexts = state.context_recover({})",
    "if type(contexts) ~= 'table' then return end",
    "for _, c in ipairs(contexts) do",
    "  print(text.base64_encode(c.key) .. '\t' ..",
    "        text.base64_encode(c.body_hash) .. '\t' ..",
    "        text.base64_encode(c.intent))",
    "end",
  ].join("\n");
}

/** Parse the read-snippet output back into a list of {key, body_hash, intent}. */
export function parseContextRecoverOutput(
  output: string,
): Array<{ key: string; body_hash: string; intent: string }> {
  const out: Array<{ key: string; body_hash: string; intent: string }> = [];
  for (const line of output.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    const parts = trimmed.split("\t");
    if (parts.length < 3) continue;
    try {
      out.push({
        key: Buffer.from(parts[0]!, "base64").toString("utf8"),
        body_hash: Buffer.from(parts[1]!, "base64").toString("utf8"),
        intent: Buffer.from(parts[2]!, "base64").toString("utf8"),
      });
    } catch {
      // base64 decode failure — skip the line (never throw)
    }
  }
  return out;
}

/** Build a Python snippet that registers ONE context via state.context_register. */
export function buildPythonContextRegisterSnippet(
  payload: {
    kind: ContextKind;
    intent: string;
    body: string;
    meta?: Record<string, unknown>;
  },
  options?: { rf?: string; capturedAt?: string },
): string {
  const capturedAt = options?.capturedAt ?? new Date().toISOString();
  return [
    "_register_ok = state.context_register(",
    "  kind=" + JSON.stringify(payload.kind) + ",",
    "  intent=" + JSON.stringify(payload.intent) + ",",
    "  body=" + JSON.stringify(payload.body) + ",",
    "  meta=" + JSON.stringify(payload.meta ?? {}) + ",",
    "  rf=" + JSON.stringify(options?.rf ?? "") + ",",
    "  captured_at=" + JSON.stringify(capturedAt) + ",",
    ")",
    "if not _register_ok:",
    "  print('[context-store] register failed:', _register_ok)",
  ].join("\n");
}

/** Build a Python snippet that recovers all contexts (base64 lines). */
export function buildPythonContextRecoverSnippet(): string {
  return [
    "import base64 as _b64",
    "_contexts = state.context_recover({})",
    "if isinstance(_contexts, list):",
    "  for _c in _contexts:",
    "    print(_b64.b64encode(_c['key'].encode('utf-8')).decode('ascii') + '\t' +",
    "          _b64.b64encode(_c['body_hash'].encode('utf-8')).decode('ascii') + '\t' +",
    "          _b64.b64encode(_c['intent'].encode('utf-8')).decode('ascii'))",
  ].join("\n");
}
