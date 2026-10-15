// src/clm/status-summary.ts
// RF-CLM-STATUS: pure renderer for /polyrepl clm status. Converts session
// observables (mode, snapshot, buffer counters, paths, managed-vs-injected bytes,
// roles breakdown) into a concise multi-line text + machine-readable DTO.
// Read-only, security-aware (R7: never raw bodies — only metadata totals).

import type { ContextDocumentSnapshot } from './types.js';
import type { ClmMode } from './config.js';
import { computeClmMetrics, formatTokens, formatRolesBreakdown, type ClmMetrics } from './metrics.js';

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
    /** RF-CLM-STATUS-METRICS: total bytes the CLM is managing across every block body. */
    managedBytes?: number;
    /** RF-CLM-STATUS-METRICS: bytes of `snapshot.text` actually injected into the LLM. */
    injectedBytes?: number;
    /** RNF-CLM-TOKENS: estimated tokens the CLM manages across every block body. */
    managedTokens?: number;
    /** RNF-CLM-TOKENS: estimated tokens of `snapshot.text` injected into the LLM. */
    injectedTokens?: number;
    /** RF-CLM-STATUS-METRICS: count of `protected === true` blocks. */
    protectedBlocks?: number;
    /** RF-CLM-STATUS-METRICS: compact role histogram. */
    rolesBreakdown?: Record<string, number>;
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
  managed: (bytes: string) => string;
  injected: (bytes: string) => string;
  protected: (n: number) => string;
  roles: (breakdown: string) => string;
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
    managed: (b) => `managed=${b}`,
    injected: (b) => `injected=${b}`,
    protected: (n) => `${n} protected`,
    roles: (b) => `roles: ${b}`,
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
    managed: (t) => `gerenciado=${t}`,
    injected: (t) => `injetado=${t}`,
    protected: (n) => `${n} protegidos`,
    roles: (b) => `papeis: ${b}`,
  },
};

/**
 * Pure renderer. No I/O. Returns {text, details} where text is the user-facing
 * multi-line summary and details is a machine-readable DTO. R7: bodies never
 * appear in text; only header-level metadata (revision, documentId, blockCount,
 * managed/injected bytes, protected count, roles breakdown).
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

  // RF-CLM-STATUS-METRICS + RNF-CLM-TOKENS: managed vs injected TOKENS + protected
  // + roles breakdown. Context management is a token budget: byte counters remain
  // in the DTO (`managedBytes`/`injectedBytes`) for machine-readable consumers, but
  // the rendered text uses TOKENS — the unit the context window actually consumes.
  // Computed ONCE here, exposed in BOTH `text` and `details`.
  let metrics: ClmMetrics | null = null;
  if (input.snapshot) {
    metrics = computeClmMetrics(input.snapshot);
    if (metrics.managedTokens > 0) {
      lines.push(T.managed(formatTokens(metrics.managedTokens)));
      details.managedTokens = metrics.managedTokens;
    }
    if (metrics.injectedTokens > 0) {
      lines.push(T.injected(formatTokens(metrics.injectedTokens)));
      details.injectedTokens = metrics.injectedTokens;
    }
    details.managedBytes = metrics.managedBytes;
    details.injectedBytes = metrics.injectedBytes;
    if (metrics.protectedBlocks > 0) {
      lines.push(T.protected(metrics.protectedBlocks));
      details.protectedBlocks = metrics.protectedBlocks;
    }
    const breakdown = formatRolesBreakdown(metrics.rolesBreakdown);
    if (breakdown !== "—") {
      lines.push(T.roles(breakdown));
      details.rolesBreakdown = { ...metrics.rolesBreakdown };
    }
  }

  // Pending buffer ops (only when > 0; anti-noise).
  const pending = input.pendingBufferOps ?? 0;
  if (pending > 0) {
    lines.push(T.pending(pending));
    details.pendingBufferOps = pending;
  }

  // RNF-CLM-TOKENS-MIRROR: the physical mirror location is ALWAYS shown when
  // known — the user must be able to find the LIVE_CONTEXT.md file on disk for
  // the current session WITHOUT toggling debug mode. Debug mode additionally
  // surfaces the verbose debug log path.
  if (input.liveContextPath) {
    lines.push(T.mirror(input.liveContextPath));
    details.liveContextPath = input.liveContextPath;
  }

  // Debug-only: debug log path.
  if (input.mode === 'debug') {
    if (input.debugLogPath) {
      lines.push(T.debug(input.debugLogPath));
      details.debugLogPath = input.debugLogPath;
    }
  }

  return { text: lines.join('\n'), details };
}