// src/clm/types.ts
// Shared types for the CLM (Live Context Module).
// RF-CLM-010, RF-CLM-011 — wire format for messages, blocks, and snapshots.

export type LiveContextMessage = {
  role: string;
  content?: unknown;
  timestamp?: number;
  [key: string]: unknown;
};

export interface DocumentBlock {
  index: number;
  id: string;
  role: string;
  protected: boolean;
  header: string;
  body: string;
  source: LiveContextMessage;
}

export interface ContextDocumentSnapshot {
  version: 1;
  revision: number;
  baselineDigest: string;
  documentId: string;
  stableDocument?: boolean;
  text: string;
  messages: LiveContextMessage[];
  blocks: DocumentBlock[];
}

export function isLiveContextMessage(v: unknown): v is LiveContextMessage {
  return typeof v === 'object' && v !== null && typeof (v as Record<string, unknown>).role === 'string';
}

export function isDocumentBlock(v: unknown): v is DocumentBlock {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.index === 'number' &&
    typeof r.id === 'string' &&
    typeof r.role === 'string' &&
    typeof r.protected === 'boolean' &&
    typeof r.header === 'string' &&
    typeof r.body === 'string' &&
    typeof r.source === 'object' && r.source !== null
  );
}