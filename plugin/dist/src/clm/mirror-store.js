// src/clm/mirror-store.ts
// RF-CLM-003 / RF-W2: one safely shared, session-scoped live-context mirror.
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
export const PREFIX = "pi-clm-polyrepl-";
const STALE_MIRROR_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const FILENAME = "LIVE_CONTEXT.md";
export function safeSessionId(sessionId) {
    const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 48);
    return safe || "session";
}
/**
 * RNF-CLM-TOKENS-MIRROR: resolve the physical on-disk path of the session's
 * live-context mirror WITHOUT performing any I/O. Pure path arithmetic — the
 * caller (status renderer / panel) can show the location even before the first
 * turn creates the file. Mirrors the layout written by `writeMirrorForSession`.
 */
export function mirrorPathForSession(opts) {
    const baseDir = resolve(opts.baseDir ?? tmpdir());
    return join(baseDir, `${PREFIX}${safeSessionId(opts.sessionId)}`, FILENAME);
}
const registry = new Map();
const locks = new Map();
/** Serialize acquire/release for a logical mirror, including async filesystem work. */
async function withKeyLock(key, operation) {
    const previous = locks.get(key) ?? Promise.resolve();
    let release;
    const current = new Promise((resolveLock) => { release = resolveLock; });
    locks.set(key, current);
    await previous;
    try {
        return await operation();
    }
    finally {
        release();
        if (locks.get(key) === current)
            locks.delete(key);
    }
}
/** Remove only stale mirrors. An active/current directory is always excluded. */
async function sweepStaleMirrors(parentDirectory, keepDirname) {
    let entries;
    try {
        entries = await readdir(parentDirectory);
    }
    catch {
        return;
    }
    const cutoff = Date.now() - STALE_MIRROR_AGE_MS;
    await Promise.all(entries.filter((n) => n.startsWith(PREFIX) && n !== keepDirname).map(async (name) => {
        const directory = join(parentDirectory, name);
        const key = resolve(directory);
        await withKeyLock(key, async () => {
            // A directory with a live local lease is not stale, even if it is old.
            if (registry.has(key))
                return;
            try {
                const s = await stat(directory);
                let newestMtime = s.mtimeMs;
                try {
                    newestMtime = Math.max(newestMtime, (await stat(join(directory, FILENAME))).mtimeMs);
                }
                catch { /* mirror not written yet */ }
                if (newestMtime < cutoff)
                    await rm(directory, { recursive: true, force: true });
            }
            catch { /* best-effort maintenance; never fail session startup */ }
        });
    }));
}
async function writeAtomic(filePath, text) {
    const tmp = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
    try {
        await writeFile(tmp, text, { encoding: "utf8", mode: 0o600 });
        await rename(tmp, filePath);
    }
    catch (error) {
        await rm(tmp, { force: true }).catch(() => undefined);
        throw error;
    }
}
/**
 * Persist a CLM snapshot by logical session without taking a long-lived lease.
 * This is used by the host's context/turn hooks, which live outside a REPL
 * session object. The same lock key serializes these writes with MirrorStore
 * writes and cleanup, preventing stale temp files and delete/write races.
 */
export async function writeMirrorForSession(opts) {
    const baseDir = resolve(opts.baseDir ?? tmpdir());
    const directory = join(baseDir, `${PREFIX}${safeSessionId(opts.sessionId)}`);
    const key = resolve(directory);
    await withKeyLock(key, async () => {
        await mkdir(baseDir, { recursive: true, mode: 0o700 });
        try {
            await mkdir(directory, { mode: 0o700 });
        }
        catch (error) {
            if (error.code !== "EEXIST")
                throw error;
            const existing = await stat(directory);
            if (!existing.isDirectory())
                throw new Error(`CLM mirror path exists but is not a directory: ${directory}`);
        }
        try {
            await chmod(directory, 0o700);
        }
        catch { /* POSIX mode is best-effort */ }
        await writeAtomic(join(directory, FILENAME), opts.text);
    });
}
/**
 * Persists LIVE_CONTEXT.md. Equal (baseDir, sessionId) pairs intentionally share
 * one directory, with an in-process lease count so one backend cannot delete
 * a mirror still held by another backend. Per-write temp names prevent races.
 */
export class MirrorStore {
    directory;
    filePath;
    disposed = false;
    key;
    constructor(directory, key) {
        this.directory = directory;
        this.filePath = join(directory, FILENAME);
        this.key = key;
    }
    static async create(opts) {
        const baseDir = resolve(opts.baseDir ?? tmpdir());
        const wanted = join(baseDir, `${PREFIX}${safeSessionId(opts.sessionId)}`);
        const key = resolve(wanted);
        const directory = await withKeyLock(key, async () => {
            await mkdir(baseDir, { recursive: true, mode: 0o700 });
            const active = registry.get(key);
            if (active) {
                active.refs += 1;
                return active.directory;
            }
            try {
                await mkdir(wanted, { mode: 0o700 });
            }
            catch (error) {
                const code = error.code;
                if (code !== "EEXIST")
                    throw error;
                const existing = await stat(wanted);
                if (!existing.isDirectory())
                    throw new Error(`CLM mirror path exists but is not a directory: ${wanted}`);
            }
            try {
                await chmod(wanted, 0o700);
            }
            catch { /* Windows/filesystem may not support POSIX modes */ }
            registry.set(key, { directory: wanted, refs: 1 });
            return wanted;
        });
        await sweepStaleMirrors(baseDir, basename(directory));
        return new MirrorStore(directory, key);
    }
    async write(text) {
        if (this.disposed)
            throw new Error("MirrorStore disposed");
        await withKeyLock(this.key, async () => {
            if (this.disposed)
                throw new Error("MirrorStore disposed");
            await writeAtomic(this.filePath, text);
        });
    }
    async read() {
        if (this.disposed)
            return undefined;
        try {
            return await readFile(this.filePath, "utf8");
        }
        catch (error) {
            if (error.code === "ENOENT")
                return undefined;
            throw error;
        }
    }
    async cleanup() {
        if (this.disposed)
            return;
        this.disposed = true;
        await withKeyLock(this.key, async () => {
            const entry = registry.get(this.key);
            if (!entry)
                return;
            entry.refs -= 1;
            if (entry.refs > 0)
                return;
            registry.delete(this.key);
            // Remove only after the last local owner releases the directory.
            await rm(entry.directory, { recursive: true, force: true });
        });
    }
}
