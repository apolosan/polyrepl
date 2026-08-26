// M3 — RF-19: memória local append-only. JSONL de fatos + índice invertido keyword.
// Data Partitioning simplificado (plano §3): sem deps externas (P-5).
import * as fs from "node:fs";
import * as path from "node:path";

export interface MemoryEntry {
  id: number;
  ts: string;
  text: string;
  meta?: Record<string, unknown>;
}

interface IndexFile {
  nextId: number;
  postings: Record<string, number[]>; // termo lowercase -> ids
}

const tokenize = (text: string): string[] =>
  text.toLowerCase().split(/[^a-zà-ÿ0-9]+/i).filter((w) => w.length > 0);

const EMPTY_INDEX: IndexFile = { nextId: 1, postings: {} };

export interface MemoryStore {
  store(text: string, meta?: Record<string, unknown>): MemoryEntry;
  search(query: string, opts?: { limit?: number }): MemoryEntry[];
  count(): number;
}

export function createMemoryStore(dir: string, now: () => string = () => new Date().toISOString()): MemoryStore {
  fs.mkdirSync(dir, { recursive: true });
  const eventsPath = path.join(dir, "events.jsonl");
  const indexPath = path.join(dir, "index.json");

  // ---- carrega fatos (JSONL é a fonte da verdade) ----
  const entries: MemoryEntry[] = [];
  if (fs.existsSync(eventsPath)) {
    for (const line of fs.readFileSync(eventsPath, "utf8").split("\n")) {
      if (line.trim() === "") continue;
      try {
        entries.push(JSON.parse(line) as MemoryEntry);
      } catch {
        // linha corrompida: append-only preserva as demais (crash-safety)
      }
    }
  }

  // ---- índice com auto-reparo: ausente/dessincronizado => rebuild do JSONL ----
  let index: IndexFile = { nextId: 1, postings: {} }; // NUNCA compartilhar objeto
  const loadIndex = (): void => {
    try {
      if (fs.existsSync(indexPath)) {
        const parsed = JSON.parse(fs.readFileSync(indexPath, "utf8")) as IndexFile;
        if (parsed && typeof parsed.nextId === "number" && parsed.nextId >= entries.length + 1) {
          index = parsed;
          return;
        }
      }
    } catch {
      /* cai no rebuild */
    }
    index = { nextId: 1, postings: {} };
    for (const e of entries) addToIndex(e);
    persistIndex();
  };
  const addToIndex = (e: MemoryEntry): void => {
    for (const term of new Set(tokenize(e.text))) {
      (index.postings[term] ??= []).push(e.id);
    }
    index.nextId = Math.max(index.nextId, e.id + 1);
  };
  const persistIndex = (): void => {
    fs.writeFileSync(indexPath, JSON.stringify(index));
  };

  loadIndex();

  return {
    store(text, meta) {
      const entry: MemoryEntry = { id: index.nextId++, ts: now(), text, ...(meta ? { meta } : {}) };
      entries.push(entry);
      fs.appendFileSync(eventsPath, JSON.stringify(entry) + "\n", "utf8");
      addToIndex(entry);
      persistIndex();
      return entry;
    },
    search(query, opts) {
      const limit = opts?.limit ?? 10;
      const terms = tokenize(query);
      const scores = new Map<number, number>();
      for (const term of terms) {
        for (const id of index.postings[term] ?? []) {
          scores.set(id, (scores.get(id) ?? 0) + 1);
        }
      }
      // ranking estável: score desc, depois id asc (determinístico)
      return [...scores.entries()]
        .sort((a, b) => b[1] - a[1] || a[0] - b[0])
        .slice(0, limit)
        .map(([id]) => entries[id - 1]!)
        .filter(Boolean);
    },
    count: () => entries.length,
  };
}
