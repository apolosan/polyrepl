// src/clm/mirror-snapshot.ts
// D3: sub-LLMs receive a MirrorSnapshot view (NOT raw file).
// Headers are always safe; bodies are exposed on demand with P-02 redaction.
import { redactBody } from './redact-body.js';
import type { ContextDocumentSnapshot } from './types.js';

export interface MirrorSnapshotHeader {
  readonly id: string;
  readonly role: string;
  readonly index: number;
  readonly protected: boolean;
}

export interface MirrorSnapshotMeta {
  readonly sessionId: string;
  readonly revision: number;
  readonly documentId: string;
  readonly stableDocument: boolean;
}

export interface MirrorSnapshot {
  readonly meta: MirrorSnapshotMeta;
  readonly headers: ReadonlyArray<MirrorSnapshotHeader>;
  /** Bodies on demand, after P-02 redaction. Returns frozen ReadonlyMap. */
  bodiesById(blockIds: readonly string[]): ReadonlyMap<string, string>;
}

export function makeMirrorSnapshot(snap: ContextDocumentSnapshot, sessionId: string): MirrorSnapshot {
  const headers: ReadonlyArray<MirrorSnapshotHeader> = Object.freeze(
    snap.blocks.map((b) => Object.freeze({ id: b.id, role: b.role, index: b.index, protected: b.protected })),
  );
  const bodyMap = new Map<string, string>(snap.blocks.map((b) => [b.id, redactBody(b.body)]));
  return {
    meta: Object.freeze({
      sessionId, revision: snap.revision,
      documentId: snap.documentId, stableDocument: !!snap.stableDocument,
    }),
    headers,
    bodiesById(ids: readonly string[]): ReadonlyMap<string, string> {
      const out = new Map<string, string>();
      for (const id of ids) {
        const body = bodyMap.get(id);
        if (typeof body === 'string') out.set(id, body);
      }
      // P-02: return a Proxy that throws on .set/.clear/.delete to enforce read-only.
      return new Proxy(out, {
        get(target, prop) {
          const v = Reflect.get(target, prop);
          if (prop === 'set' || prop === 'clear' || prop === 'delete') {
            return () => { throw new TypeError('MirrorSnapshot.bodiesById result is read-only'); };
          }
          return typeof v === 'function' ? v.bind(target) : v;
        }
      }) as ReadonlyMap<string, string>;
    },
  };
}