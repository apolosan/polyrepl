// M3 — RF-19: append-only local memory. A JSONL fact store + a keyword inverted index.
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
// Simplified Data Partitioning (plan §3): no external deps (P-5).
import * as fs from "node:fs";
import * as path from "node:path";
const tokenize = (text) => text.toLowerCase().split(/[^a-zà-ÿ0-9]+/i).filter((w) => w.length > 0);
export function createMemoryStore(dir, now = () => new Date().toISOString()) {
    fs.mkdirSync(dir, { recursive: true });
    const eventsPath = path.join(dir, "events.jsonl");
    const indexPath = path.join(dir, "index.json");
    // ---- load the facts (the JSONL is the source of truth) ----
    const entries = [];
    if (fs.existsSync(eventsPath)) {
        for (const line of fs.readFileSync(eventsPath, "utf8").split("\n")) {
            if (line.trim() === "")
                continue;
            try {
                entries.push(JSON.parse(line));
            }
            catch {
                // linha corrompida: append-only preserva as demais (crash-safety)
            }
        }
    }
    // ---- self-repairing index: absent/desynced => rebuild from the JSONL ----
    let index = { nextId: 1, postings: {} }; // NUNCA compartilhar objeto
    const loadIndex = () => {
        try {
            if (fs.existsSync(indexPath)) {
                const parsed = JSON.parse(fs.readFileSync(indexPath, "utf8"));
                if (parsed && typeof parsed.nextId === "number" && parsed.nextId >= entries.length + 1) {
                    index = parsed;
                    return;
                }
            }
        }
        catch {
            /* cai no rebuild */
        }
        index = { nextId: 1, postings: {} };
        for (const e of entries)
            addToIndex(e);
        persistIndex();
    };
    const addToIndex = (e) => {
        for (const term of new Set(tokenize(e.text))) {
            (index.postings[term] ??= []).push(e.id);
        }
        index.nextId = Math.max(index.nextId, e.id + 1);
    };
    const persistIndex = () => {
        fs.writeFileSync(indexPath, JSON.stringify(index));
    };
    loadIndex();
    return {
        store(text, meta) {
            const entry = { id: index.nextId++, ts: now(), text, ...(meta ? { meta } : {}) };
            entries.push(entry);
            fs.appendFileSync(eventsPath, JSON.stringify(entry) + "\n", "utf8");
            addToIndex(entry);
            persistIndex();
            return entry;
        },
        search(query, opts) {
            const limit = opts?.limit ?? 10;
            const terms = tokenize(query);
            const scores = new Map();
            for (const term of terms) {
                for (const id of index.postings[term] ?? []) {
                    scores.set(id, (scores.get(id) ?? 0) + 1);
                }
            }
            // stable ranking: score desc, then id asc (deterministic)
            return [...scores.entries()]
                .sort((a, b) => b[1] - a[1] || a[0] - b[0])
                .slice(0, limit)
                .map(([id]) => entries[id - 1])
                .filter(Boolean);
        },
        count: () => entries.length,
    };
}
