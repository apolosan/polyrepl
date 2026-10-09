// src/clm/annotation-store.ts
// RF-CLM-033 (minimal): in-memory annotation store.
// Commit 4 establishes the API used by the annotate/recall tools. Commit 5
// extends this with file persistence, command surface, and reconciliation.
export type AnnotationType = "pin" | "continuity" | "archive";

export const ANNOTATION_TYPES: readonly AnnotationType[] = ["pin", "continuity", "archive"];

export interface Annotation {
  id: string;
  sessionId: string;
  blockId: string;
  type: AnnotationType;
  title: string;
  body: string;
  createdAt: number;
  resolved?: boolean;
  resolvedAt?: number;
  archived?: boolean;
  archivedAt?: number;
}

export interface ListOpts {
  includeResolved?: boolean;
  includeArchived?: boolean;
}

// Module-level in-memory store. Per-session list of annotations.
import { writeFileSync, readFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
const byId = new Map<string, Annotation>();

export function _resetAnnotationsForTests(): void {
  byId.clear();
}

function isValidType(t: unknown): t is AnnotationType {
  return typeof t === "string" && (ANNOTATION_TYPES as readonly string[]).includes(t);
}

export function addAnnotation(a: Annotation): Annotation {
  if (!isValidType(a.type)) {
    throw new Error(`invalid annotation type: ${String(a.type)} (must be pin|continuity|archive)`);
  }
  byId.set(a.id, { ...a, createdAt: a.createdAt ?? Date.now() });
  return byId.get(a.id)!;
}

export function getAnnotation(id: string): Annotation | undefined {
  return byId.get(id);
}

export function listAnnotations(sessionId: string, opts: ListOpts = {}): Annotation[] {
  const all = Array.from(byId.values()).filter((a) => a.sessionId === sessionId);
  const active = all.filter((a) => !a.resolved && !a.archived);
  if (opts.includeResolved && opts.includeArchived) return all;
  if (opts.includeResolved) return all.filter((a) => !a.archived);
  if (opts.includeArchived) return all.filter((a) => !a.resolved);
  return active;
}

export function listAnnotationsByBlock(sessionId: string, blockId: string): Annotation[] {
  return Array.from(byId.values()).filter(
    (a) => a.sessionId === sessionId && a.blockId === blockId && !a.resolved,
  );
}

export function listAnnotationsByType(sessionId: string, type: AnnotationType): Annotation[] {
  return Array.from(byId.values()).filter(
    (a) => a.sessionId === sessionId && a.type === type && !a.resolved,
  );
}

export function resolveAnnotation(id: string): boolean {
  const a = byId.get(id);
  if (!a) return false;
  a.resolved = true;
  a.resolvedAt = Date.now();
  return true;
}


// ----------------------------------------------------------------------------
// RF-CLM-033 (extended): file persistence + archive + clear
// ----------------------------------------------------------------------------

export function archiveAnnotation(id: string): boolean {
  const a = byId.get(id);
  if (!a) return false;
  a.archived = true;
  a.archivedAt = Date.now();
  return true;
}

export function clearAnnotations(sessionId: string): number {
  let count = 0;
  for (const [id, a] of byId) {
    if (a.sessionId === sessionId) {
      byId.delete(id);
      count++;
    }
  }
  return count;
}

function annotationPath(sessionId: string, baseDir: string): string {
  // Use the same directory convention as the rest of CLM: .agent/polyrepl-clm/annotations/<id>.json
  return join(baseDir, "annotations", `${sessionId}.json`);
}

export function persistAnnotations(sessionId: string, baseDir: string = ".agent/polyrepl-clm"): string {
  const path = annotationPath(sessionId, baseDir);
  const list = Array.from(byId.values()).filter((a) => a.sessionId === sessionId);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(list, null, 2), "utf8");
  return path;
}

export function loadAnnotations(sessionId: string, baseDir: string = ".agent/polyrepl-clm"): Annotation[] {
  const path = annotationPath(sessionId, baseDir);
  if (!existsSync(path)) return [];
  const raw = readFileSync(path, "utf8");
  if (raw.trim() === "") return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Re-import into the in-memory store
    for (const a of parsed) {
      if (a && typeof a.id === "string") byId.set(a.id, a as Annotation);
    }
    return parsed as Annotation[];
  } catch {
    return [];
  }
}
