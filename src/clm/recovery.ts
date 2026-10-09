// src/clm/recovery.ts
// RF-CLM-044: recovery flow + status metric for continuity.
import { existsSync, statSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadSessionState, type LiveContextStateLike } from "./session-persistence.js";

export type RecoveryStatus = "ok" | "missing" | "corrupted";

export interface RecoveryReport {
  status: RecoveryStatus;
  state?: LiveContextStateLike;
  reason?: string;
}

const EXPECTED_VERSION = 1;

function sessionFilePath(sessionId: string, baseDir: string): string {
  return join(baseDir, "sessions", `${sessionId}.json`);
}

export function recoverSessionState(
  sessionId: string,
  baseDir: string = ".agent/polyrepl-clm",
): RecoveryReport {
  const path = sessionFilePath(sessionId, baseDir);
  if (!existsSync(path)) {
    return { status: "missing" };
  }
  // File exists; try to parse and validate
  const raw = readFileSync(path, "utf8");
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    return { status: "corrupted", reason: `invalid JSON: ${(e as Error).message}` };
  }
  if (!parsed || typeof parsed !== "object" || typeof parsed.version !== "number") {
    return { status: "corrupted", reason: "missing or invalid version field" };
  }
  if (parsed.version !== EXPECTED_VERSION) {
    return { status: "corrupted", reason: `unsupported version: ${parsed.version}` };
  }
  return { status: "ok", state: parsed as LiveContextStateLike };
}

export interface ContinuityMetric {
  status: RecoveryStatus;
  revision: number;
  lastSaved: number;  // epoch ms; 0 if missing
}

export function getContinuityMetric(
  sessionId: string,
  baseDir: string = ".agent/polyrepl-clm",
): ContinuityMetric {
  const report = recoverSessionState(sessionId, baseDir);
  if (report.status !== "ok" || !report.state) {
    return { status: report.status, revision: 0, lastSaved: 0 };
  }
  const path = sessionFilePath(sessionId, baseDir);
  let lastSaved = 0;
  if (existsSync(path)) {
    try {
      lastSaved = statSync(path).mtimeMs;
    } catch {
      lastSaved = 0;
    }
  }
  return {
    status: "ok",
    revision: report.state.revision,
    lastSaved,
  };
}
