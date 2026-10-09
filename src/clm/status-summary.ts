// src/clm/status-summary.ts
// RF-CLM-STATUS: pure renderer for /polyrepl clm status. Converts session
// observables (mode, snapshot, buffer counters, paths) into a concise multi-line
// text + machine-readable DTO. Read-only, security-aware (R7: never raw bodies).

import type { ContextDocumentSnapshot } from './types.js';
import type { ClmMode } from './config.js';

export interface ClmStatusInput {
  mode: ClmMode;
  sessionId: string;
  snapshot?: ContextDocumentSnapshot;
  pendingBufferOps?: number;
  liveContextPath?: string;
  debugLogPath?: string;
  locale?: 'en-us' | 'pt-br';
}

export interface ClmStatusSummary {
  text: string;
  details: {
    mode: ClmMode;
    sessionId: string;
    revision?: number;
    documentId?: string;
    blockCount?: number;
    pendingBufferOps?: number;
    liveContextPath?: string;
    debugLogPath?: string;
  };
}

// Per-locale templates. One line per field; dense, no decoration.
type Templates = {
  header: (mode: string) => string;
  session: (id: string) => string;
  doc: (id: string) => string;
  rev: (r: number) => string;
  blocks: (n: number) => string;
  pending: (n: number) => string;
  mirror: (p: string) => string;
  debug: (p: string) => string;
};

const TEMPLATES: Record<'en-us' | 'pt-br', Templates> = {
  'en-us': {
    header: (m) => `CLM [${m}]`,
    session: (id) => `session=${id}`,
    doc: (id) => `doc=${id}`,
    rev: (r) => `r=${r}`,
    blocks: (n) => `${n} blocks`,
    pending: (n) => `${n} pending edits`,
    mirror: (p) => `mirror=${p}`,
    debug: (p) => `debug-log=${p}`,
  },
  'pt-br': {
    header: (m) => `CLM [${m}]`,
    session: (id) => `sessao=${id}`,
    doc: (id) => `doc=${id}`,
    rev: (r) => `rev=${r}`,
    blocks: (n) => `${n} blocos`,
    pending: (n) => `${n} edicoes pendentes`,
    mirror: (p) => `espelho=${p}`,
    debug: (p) => `log-debug=${p}`,
  },
};

/**
 * Pure renderer. No I/O. Returns {text, details} where text is the user-facing
 * multi-line summary and details is a machine-readable DTO. R7: bodies never
 * appear in text; only header-level metadata (revision, documentId, blockCount).
 */
export function summarizeClmState(input: ClmStatusInput): ClmStatusSummary {
  const locale: 'en-us' | 'pt-br' = input.locale ?? 'en-us';
  const T = TEMPLATES[locale];
  const lines: string[] = [];
  const details: ClmStatusSummary['details'] = {
    mode: input.mode,
    sessionId: input.sessionId,
  };

  // Line 1: header (always).
  lines.push(T.header(input.mode));

  // Line 2: session id (always).
  if (input.sessionId) {
    lines.push(T.session(input.sessionId));
  }

  // Snapshot-derived: doc + revision + blockCount.
  if (input.snapshot) {
    lines.push(T.doc(input.snapshot.documentId));
    lines.push(`${T.rev(input.snapshot.revision)} | ${T.blocks(input.snapshot.blocks.length)}`);
    details.revision = input.snapshot.revision;
    details.documentId = input.snapshot.documentId;
    details.blockCount = input.snapshot.blocks.length;
  }

  // Pending buffer ops (only when > 0; anti-noise).
  const pending = input.pendingBufferOps ?? 0;
  if (pending > 0) {
    lines.push(T.pending(pending));
    details.pendingBufferOps = pending;
  }

  // Debug-only: paths.
  if (input.mode === 'debug') {
    if (input.liveContextPath) {
      lines.push(T.mirror(input.liveContextPath));
      details.liveContextPath = input.liveContextPath;
    }
    if (input.debugLogPath) {
      lines.push(T.debug(input.debugLogPath));
      details.debugLogPath = input.debugLogPath;
    }
  }

  return { text: lines.join('\n'), details };
}
