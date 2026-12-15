export interface MemoryEntry {
    id: number;
    ts: string;
    text: string;
    meta?: Record<string, unknown>;
}
export interface MemoryStore {
    store(text: string, meta?: Record<string, unknown>): MemoryEntry;
    search(query: string, opts?: {
        limit?: number;
    }): MemoryEntry[];
    count(): number;
}
export declare function createMemoryStore(dir: string, now?: () => string): MemoryStore;
