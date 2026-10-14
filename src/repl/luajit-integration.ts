// src/repl/luajit-integration.ts
// RF-LJ-04..10: integrate the LuaJIT probe with the Lua backend selection.
// Plan reference: docs/LUAJIT_DEVELOPMENT_PLAN.html (Marco 2).
import { detectLuaJit } from "./luajit-probe.js";

export interface LuaSelectionOptions {
  /** Override candidates (default: ["luajit", "lua5.5", "lua5.4", "lua"]). */
  paths?: string[];
  /** Force a specific interpreter even if LuaJIT is available. */
  forceLua?: boolean;
  /** Probe timeout in ms. */
  probeTimeoutMs?: number;
}

export interface LuaSelection {
  bin: string;
  isLuaJit: boolean;
  version?: string;
}

/**
 * Pick the best available Lua interpreter.
 * - If forceLua is set, return the first path that exists.
 * - Otherwise, probe LuaJIT first; if present, return it.
 * - Fallback to standard Lua.
 */
export async function chooseLuaInterpreter(
  opts: LuaSelectionOptions = {},
): Promise<LuaSelection | null> {
  const paths = opts.paths ?? ["luajit", "lua5.5", "lua5.4", "lua5.3", "lua5.2", "lua"];
  const timeoutMs = opts.probeTimeoutMs ?? 2000;

  if (opts.forceLua) {
    for (const p of paths) {
      if (await pathExists(p)) {
        return { bin: p, isLuaJit: false };
      }
    }
    return null;
  }

  const jit = await detectLuaJit({ paths: paths.filter((p) => p === "luajit" || p.startsWith("/") || p.includes("luajit")), timeoutMs });
  if (jit) {
    return { bin: jit.path, isLuaJit: true, version: jit.version };
  }
  for (const p of paths) {
    if (p === "luajit") continue;
    if (await pathExists(p)) {
      return { bin: p, isLuaJit: false };
    }
  }
  return null;
}

async function pathExists(p: string): Promise<boolean> {
  try {
    const { stat } = await import("node:fs/promises");
    const s = await stat(p);
    return s.isFile();
  } catch {
    return false;
  }
}

/** Returns true when /polyrepl luajit on should activate the opt-in. */
export function shouldEnableLuaJit(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.POLYREPL_LUAJIT !== "0" && env.POLYREPL_LUAJIT !== "off";
}
