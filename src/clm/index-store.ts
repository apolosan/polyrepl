// src/clm/index-store.ts
// RF-CLM-IDX-09: ONE registry for the [CLM] index, keyed by session. Last write wins, so the
// result never depends on write order, on the host, or on who owns the CLM domain.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface ClmIndexEntry {
  role: "assistant";
  text: string;
  /** Diagnostic only: "polyrepl" | "pi-clm" | "claude". Never used to resolve the entry. */
  source: string;
}

interface IndexFile {
  v: 1;
  sessions: Record<string, ClmIndexEntry>;
}

const INDEX_SEGMENTS = [".agent", "clm", "index.json"] as const;

export function indexFilePath(projectRoot: string): string {
  return join(projectRoot, ...INDEX_SEGMENTS);
}

/** Missing, unreadable or corrupt file behaves as empty: the registry is derived state. */
function readIndexFile(projectRoot: string): IndexFile {
  const empty: IndexFile = { v: 1, sessions: {} };
  try {
    const parsed: unknown = JSON.parse(readFileSync(indexFilePath(projectRoot), "utf8"));
    const candidate = parsed as Partial<IndexFile> | null;
    if (candidate?.v !== 1 || typeof candidate.sessions !== "object" || candidate.sessions === null) return empty;
    return { v: 1, sessions: candidate.sessions as Record<string, ClmIndexEntry> };
  } catch {
    return empty;
  }
}

export function readIndexEntry(projectRoot: string, sessionId: string): ClmIndexEntry | undefined {
  if (sessionId === "") return undefined;
  const entry = readIndexFile(projectRoot).sessions[sessionId];
  if (!entry || entry.role !== "assistant") return undefined;
  const text = typeof entry.text === "string" ? entry.text : "";
  if (text.trim() === "") return undefined;
  return { role: "assistant", text, source: typeof entry.source === "string" ? entry.source : "" };
}

export function writeIndexEntry(projectRoot: string, sessionId: string, entry: ClmIndexEntry): void {
  if (sessionId === "") return;
  const text = entry.text.trim();
  const index = readIndexFile(projectRoot);
  if (text === "") delete index.sessions[sessionId];
  else index.sessions[sessionId] = { role: "assistant", text, source: entry.source };
  const path = indexFilePath(projectRoot);
  try {
    mkdirSync(dirname(path), { recursive: true });
    const temporaryPath = `${path}.${process.pid}.tmp`;
    writeFileSync(temporaryPath, `${JSON.stringify(index, null, 2)}\n`, "utf8");
    renameSync(temporaryPath, path);
  } catch {
    // Derived state: a failed write must never break the turn or the section.
  }
}
