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
}

export interface ListOpts {
  includeResolved?: boolean;
}

// Module-level in-memory store. Per-session list of annotations.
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
  return opts.includeResolved ? all : all.filter((a) => !a.resolved);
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
