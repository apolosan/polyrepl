// src/clm/session-persistence.ts
// RF-CLM-032: complete session entry persistence.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type { LiveContextMessage } from "./types.js";

export interface LiveContextStateLike {
  version: number;
  enabled: boolean;
  revision: number;
  sourceDigest?: string;
  messages?: LiveContextMessage[];
}

function sessionPath(sessionId: string, baseDir: string): string {
  return join(baseDir, "sessions", `${sessionId}.json`);
}

export function saveSessionState(
  sessionId: string,
  state: LiveContextStateLike,
  baseDir: string = ".agent/polyrepl-clm",
): string {
  const path = sessionPath(sessionId, baseDir);
  mkdirSync(join(baseDir, "sessions"), { recursive: true });
  writeFileSync(path, JSON.stringify(state, null, 2), "utf8");
  return path;
}

export function loadSessionState(
  sessionId: string,
  baseDir: string = ".agent/polyrepl-clm",
): LiveContextStateLike | null {
  const path = sessionPath(sessionId, baseDir);
  if (!existsSync(path)) return null;
  const raw = readFileSync(path, "utf8");
  if (raw.trim() === "") return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || typeof parsed.version !== "number") return null;
    return parsed as LiveContextStateLike;
  } catch {
    return null;
  }
}

export function listSessions(baseDir: string = ".agent/polyrepl-clm"): string[] {
  const dir = join(baseDir, "sessions");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""))
    .sort();
}

export function deleteSessionState(
  sessionId: string,
  baseDir: string = ".agent/polyrepl-clm",
): boolean {
  const path = sessionPath(sessionId, baseDir);
  if (!existsSync(path)) return false;
  unlinkSync(path);
  return true;
}
