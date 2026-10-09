// src/clm/block-integrity.ts
// RF-CLM-043: block header integrity (mismatch detection).
// Verifies that a DocumentBlock's id/role/protected attributes match the
// metadata in its header string (e.g. "[0] user (b-0, protected)").
import type { DocumentBlock } from "./types.js";

export interface ParsedHeader {
  index: number;
  role: string;
  id: string;
  protected: boolean;
}

export interface IntegrityCheckResult {
  ok: boolean;
  mismatch?: string;
}

const HEADER_RE = /^\[(\d+)\]\s+(\S+)\s+\(([^,)]+)(?:,\s*protected)?\)/;

export function parseBlockHeader(header: string): ParsedHeader | null {
  const m = HEADER_RE.exec(header);
  if (!m) return null;
  return {
    index: parseInt(m[1]!, 10),
    role: m[2]!,
    id: m[3]!,
    protected: header.includes("protected"),
  };
}

export function verifyBlockIntegrity(block: DocumentBlock): IntegrityCheckResult {
  const p = parseBlockHeader(block.header);
  if (!p) {
    return { ok: false, mismatch: `unparseable header: ${block.header}` };
  }
  if (p.id !== block.id) {
    return { ok: false, mismatch: `id mismatch: header=${p.id} block=${block.id}` };
  }
  if (p.role !== block.role) {
    return { ok: false, mismatch: `role mismatch: header=${p.role} block=${block.role}` };
  }
  if (p.protected !== block.protected) {
    return { ok: false, mismatch: `protected mismatch: header=${p.protected} block=${block.protected}` };
  }
  return { ok: true };
}

export function detectBlockMismatches(blocks: DocumentBlock[]): DocumentBlock[] {
  return blocks.filter((b) => !verifyBlockIntegrity(b).ok);
}
