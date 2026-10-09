// src/clm/mirror-store.ts
// F-01 / P-01: directory prefix MUST be 'pi-clm-polyrepl-' (NOT 'pi-live-context-' from pi-clm)
// to prevent session collision with the standalone pi-clm extension.
// RF-CLM-003: persistent storage of the mirror text.
import { chmod, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { randomUUID } from 'node:crypto';

/** F-01 / P-01: prefix is polyrepl-specific. NEVER use the pi-clm default. */
export const PREFIX = 'pi-clm-polyrepl-';

const STALE_MIRROR_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const FILENAME = 'LIVE_CONTEXT.md';

/** Sanitize a sessionId for safe use as a directory name. */
export function safeSessionId(sessionId: string): string {
  const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 48);
  return safe || 'session';
}

/** Best-effort cleanup of stale mirror dirs (> STALE_MIRROR_AGE_MS old). */
async function sweepStaleMirrors(parentDirectory: string, keepDirname?: string): Promise<void> {
  let entries: string[];
  try { entries = await readdir(parentDirectory); } catch { return; }
  const cutoff = Date.now() - STALE_MIRROR_AGE_MS;
  await Promise.all(entries.filter((n) => n.startsWith(PREFIX)).map(async (name) => {
    if (name === keepDirname) return;
    try {
      const s = await stat(join(parentDirectory, name));
      if (s.mtimeMs < cutoff) await rm(join(parentDirectory, name), { recursive: true, force: true });
    } catch { /* ignore */ }
  }));
}

export interface MirrorStoreOptions {
  /** Unique session identifier (sanitized). */
  sessionId: string;
  /** Parent directory for the mirror. Defaults to os.tmpdir(). */
  baseDir?: string;
}

/**
 * MirrorStore persists the rendered LIVE_CONTEXT.md file for one session.
 * P-01 fix: directory name always starts with 'pi-clm-polyrepl-' (no collision with pi-clm).
 */
export class MirrorStore {
  readonly directory: string;
  readonly filePath: string;
  private disposed = false;

  private constructor(directory: string) {
    this.directory = directory;
    this.filePath = join(directory, FILENAME);
  }

  static async create(opts: MirrorStoreOptions): Promise<MirrorStore> {
    const safe = safeSessionId(opts.sessionId);
    const baseDir = opts.baseDir ?? tmpdir();
    const wanted = join(baseDir, `${PREFIX}${safe}-${randomUUID().slice(0, 8)}`);
    let directory: string;
    try {
      directory = await mkdtemp(wanted); // appends random suffix; safe even if collision
    } catch {
      // F-01 collision fallback: suffix with PID and try again.
      directory = await mkdtemp(`${wanted}-${process.pid}-${randomUUID().slice(0, 4)}`);
    }
    // Best-effort chmod 0700 on POSIX; ignore on Windows.
    try { await chmod(directory, 0o700); } catch { /* ignore */ }
    await sweepStaleMirrors(baseDir, basename(directory));
    return new MirrorStore(directory);
  }

  async write(text: string): Promise<void> {
    if (this.disposed) throw new Error('MirrorStore disposed');
    const tmp = this.filePath + '.tmp';
    await writeFile(tmp, text, 'utf8');
    await rename(tmp, this.filePath);
  }

  async read(): Promise<string | undefined> {
    if (this.disposed) return undefined;
    try { return await readFile(this.filePath, 'utf8'); }
    catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw err;
    }
  }

  async cleanup(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await rm(this.directory, { recursive: true, force: true });
  }
}