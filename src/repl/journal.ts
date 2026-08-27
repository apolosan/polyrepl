// RF-05: log episódico append-only (.agent/events.log) — uma linha JSON por turno.
import * as fs from "node:fs";
import * as path from "node:path";

export interface JournalEvent {
  event: "turn";
  status: "ok" | "err" | "timeout";
  durationMs: number;
  scriptBytes: number;
  outputBytes: number;
  ts: string;
  [key: string]: unknown;
}

export function appendEvent(logPath: string, entry: Omit<JournalEvent, "ts">): void {
  const line = JSON.stringify({ ...entry, ts: new Date().toISOString() });
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.appendFileSync(logPath, line + "\n", { encoding: "utf8" });
}

export function readEvents(logPath: string): JournalEvent[] {
  if (!fs.existsSync(logPath)) return [];
  return fs
    .readFileSync(logPath, "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as JournalEvent);
}
