// RF-78: JsBackend — third Adapter behind InterpreterBackend (RF-99 consolidation).
// Mirrors LuaBackend's structure; spawns node child process running bridge.mjs.
// Sentinel/nonce protocol: "<<JSREPL:<hex_nonce>:OK|ERR:<hex_payload>>>".
import { getPolyreplVersion } from "../version.js";
import type {
  BackendDiscovery,
  DiscoverOpts,
  DumpOpts,
  GlobalsInput,
  InterpreterBackend,
  PreambleOpts,
  RestoreOpts,
  SpawnCtx,
} from "./backend.js";
import {
  buildJsHostCallTurnChunk as jsHostCallChunk,
  buildJsHostResumeChunk as jsResumeChunk,
  buildJsTurnChunk as jsTurnChunk,
} from "./turnchunk.js";

/** Default JSREPL sentinel prefix (mirrors LUAREPL). */
export const JSREPL_SENTINEL_PREFIX = "JSREPL";

/** JS preamble loaded once at boot — establishes globalThis.AGENT_STATE root and dump helper. */
const JS_INIT_PREAMBLE = `
"use strict";
// JSREPL_LOADFN = Function (we use new Function() per turn).
globalThis.AGENT_STATE = globalThis.AGENT_STATE || {};
globalThis.LUAREPL_HEX = function(s) {
  // Mirror Lua: hex-encode a UTF-8 string (used by snapshot helpers).
  return Buffer.from(String(s), "utf8").toString("hex");
};
globalThis.LUAREPL_DUMP = function(p) {
  const fs = require("node:fs");
  try {
    const json = JSON.stringify(globalThis.AGENT_STATE, null, 2);
    fs.writeFileSync(p, "AGENT_STATE=" + json + "\n", "utf8");
    return Object.keys(globalThis.AGENT_STATE).length;
  } catch (e) {
    return -1;
  }
};
// RF-JSH-17: llm_query/rlm_query are owned by the bridge host-call channel
// (src/js/bridge.mjs). The preamble must NOT shadow them with throwing stubs.
`;

function jsQ(str: string): string {
  // Mirror LuaQ — JS-string-escape a string for embedding.
  return JSON.stringify(str);
}

/**
 * Discover node >= 18 binary. Honor POLYREPL_NODE override, then PATH probe.
 * Returns { bin, version, args } where args is the launcher shape for bridge.mjs.
 */
export async function discoverJsInterpreter(
  opts: DiscoverOpts = {},
): Promise<BackendDiscovery> {
  const override = opts.overrideBin ?? process.env.POLYREPL_NODE ?? "";
  const candidates: string[] = [];
  if (override) candidates.push(override);
  // Always try "node" (PATH lookup) as last fallback.
  candidates.push("node");

  const errors: string[] = [];
  for (const bin of candidates) {
    try {
      const probe = opts.probe ?? defaultProbe(bin);
      const r = await probe();
      if (!r?.ok) {
        errors.push(`${bin}: probe failed`);
        continue;
      }
      const major = parseInt(String(r.version).split(".")[0] ?? "0", 10);
      if (Number.isNaN(major) || major < 18) {
        errors.push(`${bin}: version ${r.version} < 18`);
        continue;
      }
      return { bin, version: r.version as string };
    } catch (e) {
      errors.push(`${bin}: ${(e as Error).message}`);
    }
  }
  const candidateList = ["POLYREPL_NODE", "/usr/bin/node", "/usr/local/bin/node", "node (PATH)"];
  throw new Error(
    `JSREPL: no Node.js >= 18 found. Tried: ${candidates.join(", ")}. ` +
    `Hint: set POLYREPL_NODE=/path/to/node. Candidates: ${candidateList.join(", ")}. ` +
    `Underlying errors: ${errors.join("; ")}`,
  );
}

/** Default probe: spawn `node --version` and parse stdout. */
function defaultProbe(bin: string): () => Promise<{ ok: boolean; version: string }> {
  return async () => {
    const { spawn } = await import("node:child_process");
    return new Promise((resolve) => {
      const proc = spawn(bin, ["--version"], { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      proc.stdout.on("data", (c) => (out += c.toString("utf8")));
      proc.stderr.on("data", (c) => (err += c.toString("utf8")));
      proc.on("error", () => resolve({ ok: false, version: "" }));
      proc.on("close", (code) => {
        if (code !== 0) {
          resolve({ ok: false, version: "" });
          return;
        }
        // "v24.16.0" -> "24.16.0" — strip leading "v" from "node --version" output
        const v = out.trim().replace(/^v/, "");
        resolve({ ok: true, version: v });
      });
    });
  };
}

export class JsBackend implements InterpreterBackend {
  readonly language = "js" as const;

  async discover(opts: DiscoverOpts = {}): Promise<BackendDiscovery> {
    return discoverJsInterpreter(opts);
  }

  /**
   * Spawn args: jsrepl passes the bridge.mjs path as a positional arg.
   * The host (session) appends the bridge path itself; we return [] here
   * so the canonical Lua-style `["-i"]` shape is preserved by the bridge launcher.
   */
  spawnArgs(_discovery?: BackendDiscovery, _ctx?: SpawnCtx): string[] {
    return [];
  }

  /** JS preamble loaded once at boot — globalThis.AGENT_STATE + helpers + dump fn. */
  preamble(): string {
    return JS_INIT_PREAMBLE;
  }

  /** One physical chunk defining per-project runtime globals. */
  buildGlobalsChunk(opts: GlobalsInput): string {
    return (
      `globalThis.LUAREPL_PROJECT_ROOT = ${jsQ(opts.projectRoot)};
` +
      `globalThis.LUAREPL_MCP_BRIDGE = ${jsQ(JSON.stringify(opts.execPath) + " " + JSON.stringify(opts.bridgePath))};
` +
      `globalThis.LUAREPL_HELPERS_DIR = ${jsQ(opts.helpersDir)};`
    );
  }

  /** Wraps helpers source into a load-and-call chunk with a safe fence. */
  helpersLoadChunk(helpersSource: string): string {
    // JS doesn't have Lua-style [[...]] long strings, but the helpers source is
    // already a self-contained IIFE; we eval it directly.
    return `(function () { ${helpersSource}\n })();`;
  }

  /** One physical line executing `code` with the turn nonce. */
  buildTurnChunk(code: string, nonce: string): string {
    return jsTurnChunk(code, nonce);
  }

  buildHostCallTurnChunk(script: string, nonce: string): string {
    return jsHostCallChunk(script, nonce);
  }

  buildHostResumeChunk(result: string, nonce: string): string {
    return jsResumeChunk(result, nonce);
  }

  /** Snapshot file name (one per backend; lua=lua, python=py, js=js). */
  snapshotFileName(): string {
    return "agent_state.js";
  }

  /** Snippet restoring AGENT_STATE from the snapshot path. */
  restoreSnippet(snapshotPath: string, nonce: string, opts?: RestoreOpts): string {
    // JS-side restore: read both state sources, JSON-parse, rebuild AGENT_STATE.
    // Legacy compatibility: detect zstd magic 0x28b52ffd from older compressed snapshots. The
    // current shared cross-REPL file is raw JSON; RF-95: every
    // source is UNIONED so no cross-REPL key is ever dropped, with precedence
    // native < canonical JSON < live in-process keys (the canonical JSON is the
    // freshest cross-REPL source; live keys win per RF-03).
    // RNF-24 (Lua pcall parity): a missing/corrupt jsonPath OR a missing/corrupt
    // native snapshot degrades silently instead of killing the session.
    //
    // RF-01/RF-768: the emitted body is ONE physical line. Comments inside it MUST
    // be block comments: a `//` comment has no newline to terminate it, so it
    // swallows every following statement and the body stops parsing
    // ("SyntaxError: Unexpected token ')'" — the reported field failure).
    const esc = JSON.stringify(snapshotPath);
    const jsonPath = opts?.jsonPath ? JSON.stringify(opts.jsonPath) : "null";
    return (
      `(function () {` +
      ` const fs = require("node:fs");` +
      ` const zlib = require("node:zlib");` +
      ` const pick = function (o) { const out = {}; if (o && typeof o === "object") for (const k of Object.keys(o)) out[k] = o[k]; return out; };` +
      ` const inProc = pick(globalThis.AGENT_STATE);` +
      ` let fromJson = {};` +
      ` if (${jsonPath}) {` +
      `   try {` +
      `     let buf = fs.readFileSync(${jsonPath});` +
      `     if (buf.length >= 4 && buf[0] === 0x28 && buf[1] === 0xb5 && buf[2] === 0x2f && buf[3] === 0xfd) {` +
      `       buf = zlib.zstdDecompressSync(buf);` +
      `     }` +
      `     const parsedJson = JSON.parse(buf.toString("utf8").replace(/^AGENT_STATE=/, ""));` +
      `     fromJson = pick(parsedJson && parsedJson.version === 1 && typeof parsedJson.backend === "string" && typeof parsedJson.created_at === "string" && parsedJson.data && typeof parsedJson.data === "object" ? parsedJson.data : parsedJson);` +
      `   } catch (_je) { /* RNF-24 fail-safe: jsonPath missing/corrupt/zstd-broken -> skip silently */ }` +
      ` }` +
      ` let fromNative = {};` +
      ` try {` +
      `   fromNative = pick(JSON.parse(fs.readFileSync(${esc}, "utf8").replace(/^AGENT_STATE=/, "")));` +
      ` } catch (_ne) { /* RNF-24 fail-safe: native snapshot missing/corrupt -> keep the other sources */ }` +
      ` globalThis.AGENT_STATE = Object.assign({}, fromNative, fromJson, inProc);` +
      ` process.stdout.write("<<${JSREPL_SENTINEL_PREFIX}:${nonce}:OK>>\\n");` +
      ` })();`
    );
  }

  /** Serializer snippet persisting AGENT_STATE to the snapshot path. */
  dumpSnippet(snapshotPath: string, nonce: string, opts?: DumpOpts): string {
    // RF-01/RF-768: single physical line — block comments only; a `//` comment
    // would swallow the rest of the emitted body (see restoreSnippet).
    const esc = JSON.stringify(snapshotPath);
    const jsonPath = opts?.jsonPath ? JSON.stringify(opts.jsonPath) : "null";
    return (
      `(function () {` +
      ` const fs = require("node:fs");` +
      ` const zlib = require("node:zlib");` +
      ` const pick = function (o) { const out = {}; if (o && typeof o === "object") for (const k of Object.keys(o)) out[k] = o[k]; return out; };` +
      ` const rawState = (globalThis.AGENT_STATE && typeof globalThis.AGENT_STATE === "object") ? globalThis.AGENT_STATE : {};` +
      ` const cleanState = function (value, depth, seen) { if (depth > 32) return undefined; if (value === null || typeof value === "string" || typeof value === "boolean") return value;` +
      ` if (typeof value === "number") return Number.isFinite(value) ? value : undefined; if (typeof value !== "object") return undefined;` +
      ` if (!Array.isArray(value)) { const proto = Object.getPrototypeOf(value); if (proto !== Object.prototype && proto !== null) return undefined; }` +
      ` if (seen.has(value)) return undefined; seen.add(value); let out; if (Array.isArray(value)) { out = []; for (const item of value) { const cleaned = cleanState(item, depth + 1, seen); out.push(cleaned === undefined ? null : cleaned); } }` +
      ` else { out = {}; for (const key of Object.keys(value)) { let cleaned; try { cleaned = cleanState(value[key], depth + 1, seen); } catch (_getter) { cleaned = undefined; } if (cleaned !== undefined) out[key] = cleaned; } }` +
      ` seen.delete(value); return out; };` +
      ` let st = {}; try { st = cleanState(rawState, 0, new WeakSet()) || {}; } catch (_cleanError) { st = {}; }` +
      ` const json = JSON.stringify(st, null, 2);` +
      ` const nativeTmp = ${esc} + "." + process.pid + ".tmp";` +
      ` fs.writeFileSync(nativeTmp, "AGENT_STATE=" + json + "\\n", { encoding: "utf8", mode: 0o600 });` +
      ` fs.renameSync(nativeTmp, ${esc});` +
      ` if (${jsonPath}) {` +
      `   let lockPath = ${jsonPath} + ".lock"; let lockTaken = false; let lockStart = Date.now();` +
      `   try {` +
      `     while (!lockTaken) { try { fs.mkdirSync(lockPath, { mode: 0o700 }); lockTaken = true; } catch (_le) {` +
      `       try { if (Date.now() - fs.statSync(lockPath).mtimeMs > 120000) fs.rmdirSync(lockPath); } catch (_stale) {}` +
      `       if (Date.now() - lockStart > 15000) throw new Error("timed out waiting for AGENT_STATE lock");` +
      `       Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);` +
      `     } }` +
      `     let latest = {};` +
      `     try { let old = fs.readFileSync(${jsonPath}); if (old.length >= 4 && old[0] === 0x28 && old[1] === 0xb5 && old[2] === 0x2f && old[3] === 0xfd) old = zlib.zstdDecompressSync(old);` +
      `       const parsed = JSON.parse(old.toString("utf8").replace(/^AGENT_STATE=/, "")); latest = pick(parsed && parsed.version === 1 && typeof parsed.backend === "string" && typeof parsed.created_at === "string" && parsed.data && typeof parsed.data === "object" ? parsed.data : parsed); } catch (_readError) {}` +
      `     const merged = Object.assign({}, latest, st);` +
      `     const sharedTmp = ${jsonPath} + "." + process.pid + "." + Math.random().toString(16).slice(2) + ".tmp";` +
      `     fs.writeFileSync(sharedTmp, JSON.stringify(merged, null, 2) + "\\n", { encoding: "utf8", mode: 0o600 });` +
      `     fs.renameSync(sharedTmp, ${jsonPath});` +
      `   } catch (_je) { /* RNF-24: a shared-state write failure stays non-fatal */ }` +
      `   finally { if (lockTaken) { try { fs.rmdirSync(lockPath); } catch (_unlock) {} } }` +
      ` }` +
      ` const keys = Object.keys(st);` +
      ` process.stdout.write("<<${JSREPL_SENTINEL_PREFIX}_RET>>" + Buffer.from(String(keys.length), "utf8").toString("hex") + "\\n");` +
      ` process.stdout.write("<<${JSREPL_SENTINEL_PREFIX}_RET>>" + Buffer.from(keys.join(","), "utf8").toString("hex") + "\\n");` +
      ` process.stdout.write("<<${JSREPL_SENTINEL_PREFIX}_RET>>" + Buffer.from(String(keys.length), "utf8").toString("hex") + "\\n");` +
      ` process.stdout.write("<<${JSREPL_SENTINEL_PREFIX}:${nonce}:OK>>\\n");` +
      ` })();`
    );
  }

  /** Snippet producing the one-shot [HELPERS] catalog text (RET channel). */
  catalogSnippet(): string {
    // RF-JSH-03: emit the catalog as a RET frame — the host reads [HELPERS] from
    // the RET channel (session.ts) and a bare stdout write left the JSREPL
    // section as "(helpers catalog unavailable)".
    return (
      `process.stdout.write("<<${JSREPL_SENTINEL_PREFIX}_RET>>" + ` +
      `Buffer.from(typeof helpers !== "undefined" && helpers && helpers.catalog ? String(helpers.catalog()) : "", "utf8").toString("hex") + "\\n");`
    );
  }

  /**
   * RF-XLANG-03: JSREPL is a pooled session, so keys another REPL wrote after
   * boot must be merged before each turn. Fills ONLY missing keys (local state
   * wins) and degrades silently on a missing/corrupt map. Single physical line
   * (block comments only), same constraint as restoreSnippet.
   */
  sharedRefreshSnippet(jsonPath: string): string {
    const p = jsQ(jsonPath);
    return (
      `(function () {` +
      ` try {` +
      `  const fs = require("node:fs");` +
      `  if (!fs.existsSync(${p})) return;` +
      `  const parsed = JSON.parse(fs.readFileSync(${p}, "utf8").replace(/^AGENT_STATE=/, ""));` +
      `  const data = (parsed && parsed.version === 1 && typeof parsed.backend === "string" && typeof parsed.created_at === "string" && parsed.data && typeof parsed.data === "object") ? parsed.data : parsed;` +
      `  if (!data || typeof data !== "object" || Array.isArray(data)) return;` +
      `  const state = (globalThis.AGENT_STATE && typeof globalThis.AGENT_STATE === "object") ? globalThis.AGENT_STATE : (globalThis.AGENT_STATE = {});` +
      `  for (const key of Object.keys(data)) { if (!Object.prototype.hasOwnProperty.call(state, key)) state[key] = data[key]; }` +
      ` } catch (_e) { /* RF-XLANG-03 fail-safe: a broken map never breaks the turn */ }` +
      ` })();`
    );
  }

  /** [ENV] line for this language. */
  envLine(info: { version: string; bin: string; polyrepl: string; kernel?: string; jc?: string; zmq?: string }): string {
    // RF-96: key is "polyrepl" (canonical package version).
    return `lang=js node=${info.version} rep=bridge polyrepl=${info.polyrepl}`;
  }
}
