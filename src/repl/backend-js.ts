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
globalThis.llm_query = function(prompt, _opts) {
  throw new Error("llm_query not supported in JSREPL v1");
};
globalThis.rlm_query = function(query, ctx, _opts) {
  throw new Error("rlm_query not supported in JSREPL v1");
};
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
    // JS-side restore: read the file, JSON-parse, replace AGENT_STATE keys.
    const esc = JSON.stringify(snapshotPath);
    const jsonPath = opts?.jsonPath ? JSON.stringify(opts.jsonPath) : "null";
    return (
      `(function () {` +
      ` const fs = require("node:fs");` +
      ` try {` +
      `   let stashed = null;` +
      `   if (globalThis.AGENT_STATE && typeof globalThis.AGENT_STATE === "object") {` +
      `     stashed = {};` +
      `     for (const k of Object.keys(globalThis.AGENT_STATE)) stashed[k] = globalThis.AGENT_STATE[k];` +
      `   }` +
      `   if (${jsonPath}) {` +
      `     const raw = fs.readFileSync(${jsonPath}, "utf8");` +
      `     const dec = JSON.parse(raw.replace(/^AGENT_STATE=/, ""));` +
      `     globalThis.AGENT_STATE = dec;` +
      `   }` +
      `   const raw = fs.readFileSync(${esc}, "utf8");` +
      `   const dec = JSON.parse(raw.replace(/^AGENT_STATE=/, ""));` +
      `   if (stashed && typeof dec === "object" && dec) {` +
      `     for (const k of Object.keys(stashed)) dec[k] = stashed[k];` +
      `   }` +
      `   globalThis.AGENT_STATE = dec;` +
      `   process.stdout.write("<<${JSREPL_SENTINEL_PREFIX}:${nonce}:OK>>\\n");` +
      ` } catch (e) {` +
      `   process.stdout.write("<<${JSREPL_SENTINEL_PREFIX}:${nonce}:ERR:" + Buffer.from(String(e && e.message || e), "utf8").toString("hex") + ">>\\n");` +
      ` }` +
      ` })();`
    );
  }

  /** Serializer snippet persisting AGENT_STATE to the snapshot path. */
  dumpSnippet(snapshotPath: string, nonce: string, opts?: DumpOpts): string {
    const esc = JSON.stringify(snapshotPath);
    const jsonPath = opts?.jsonPath ? JSON.stringify(opts.jsonPath) : "null";
    return (
      `(function () {` +
      ` const fs = require("node:fs");` +
      ` try {` +
      `   const json = JSON.stringify(globalThis.AGENT_STATE || {}, null, 2);` +
      `   fs.writeFileSync(${esc}, "AGENT_STATE=" + json + "\\n", "utf8");` +
      `   if (${jsonPath}) fs.writeFileSync(${jsonPath}, json, "utf8");` +
      `   const keys = Object.keys(globalThis.AGENT_STATE || {});` +
      `   process.stdout.write("<<${JSREPL_SENTINEL_PREFIX}_RET>>" + Buffer.from(String(keys.length), "utf8").toString("hex") + "\\n");` +
      `   process.stdout.write("<<${JSREPL_SENTINEL_PREFIX}_RET>>" + Buffer.from(keys.join(","), "utf8").toString("hex") + "\\n");` +
      `   process.stdout.write("<<${JSREPL_SENTINEL_PREFIX}_RET>>" + Buffer.from(String(keys.length), "utf8").toString("hex") + "\\n");` +
      `   process.stdout.write("<<${JSREPL_SENTINEL_PREFIX}:${nonce}:OK>>\\n");` +
      ` } catch (e) {` +
      `   process.stdout.write("<<${JSREPL_SENTINEL_PREFIX}:${nonce}:ERR:" + Buffer.from(String(e && e.message || e), "utf8").toString("hex") + ">>\\n");` +
      ` }` +
      ` })();`
    );
  }

  /** Snippet producing the one-shot [HELPERS] catalog text (RET channel). */
  catalogSnippet(): string {
    return "process.stdout.write(typeof helpers !== \"undefined\" && helpers.catalog ? helpers.catalog() : \"\");";
  }

  /** [ENV] line for this language. */
  envLine(info: { version: string; bin: string; polyrepl: string; kernel?: string; jc?: string; zmq?: string }): string {
    // RF-96: key is "polyrepl" (canonical package version).
    return `lang=js node=${info.version} rep=bridge polyrepl=${info.polyrepl}`;
  }
}
