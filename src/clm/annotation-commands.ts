// src/clm/annotation-commands.ts
// RF-CLM-033 (extended): /polyrepl clm annotations <action> command surface.
import { resolveClmSessionId } from "./session-id.js";
import {
  addAnnotation,
  archiveAnnotation,
  clearAnnotations,
  getAnnotation,
  listAnnotations,
  resolveAnnotation,
  type Annotation,
  type AnnotationType,
  ANNOTATION_TYPES,
} from "./annotation-store.js";

export interface CommandResult {
  ok: boolean;
  text: string;
}

export const ANNOTATIONS_HELP = [
  "usage: /polyrepl clm annotations <action> [args]",
  "",
  "actions:",
  "  list                 list all annotations in the current session",
  "  show <id>            show one annotation in detail",
  "  create --block <b> --type <pin|continuity|archive> --title <t> [--body <text>]",
  "  resolve --id <id>    mark an annotation as resolved",
  "  archive --id <id>    mark an annotation as archived (kept for history)",
  "  clear                remove all annotations for the current session",
].join("\n");

function currentSessionId(explicitSessionId?: string): string {
  return resolveClmSessionId(undefined, explicitSessionId);
}

function makeId(): string {
  return "a-" + Math.random().toString(36).slice(2, 10) + "-" + Date.now().toString(36);
}

function parseFlags(rest: string): Record<string, string> {
  const out: Record<string, string> = {};
  // Split by whitespace, but allow quoted values
  const re = /--(\w+)(?:\s+\"([^\"]*)\"|\s+(\S+))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rest)) !== null) {
    out[m[1]!] = m[2] ?? m[3] ?? "";
  }
  return out;
}

export function runAnnotationsCommand(args: string, explicitSessionId?: string): CommandResult {
  const trimmed = (args ?? "").trim();
  if (trimmed === "") {
    return { ok: true, text: ANNOTATIONS_HELP };
  }
  const parts = trimmed.split(/\s+/);
  const action = parts[0]!;
  const rest = trimmed.slice(action.length).trim();

  if (action === "list") {
    const sessionId = currentSessionId(explicitSessionId);
    const items = listAnnotations(sessionId, { includeResolved: true, includeArchived: true });
    return { ok: true, text: JSON.stringify(items, null, 2) };
  }

  if (action === "show") {
    const id = parts[1];
    if (!id) return { ok: false, text: "usage: show <id>" };
    const a = getAnnotation(id);
    if (!a) return { ok: false, text: `annotation not found: ${id}` };
    return { ok: true, text: JSON.stringify(a, null, 2) };
  }

  if (action === "create") {
    const flags = parseFlags(rest);
    if (!flags.block) return { ok: false, text: "create requires --block <b>" };
    const type = (flags.type ?? "") as AnnotationType;
    if (!ANNOTATION_TYPES.includes(type)) {
      return { ok: false, text: `create requires --type in ${ANNOTATION_TYPES.join("|")}` };
    }
    if (!flags.title) return { ok: false, text: "create requires --title <t>" };
    const a: Annotation = {
      id: makeId(),
      sessionId: currentSessionId(explicitSessionId),
      blockId: flags.block,
      type,
      title: flags.title,
      body: flags.body ?? "",
      createdAt: Date.now(),
    };
    const stored = addAnnotation(a);
    return { ok: true, text: `created ${stored.id} (${stored.type}) on block ${stored.blockId}` };
  }

  if (action === "resolve") {
    const flags = parseFlags(rest);
    if (!flags.id) return { ok: false, text: "resolve requires --id <id>" };
    const ok = resolveAnnotation(flags.id);
    if (!ok) return { ok: false, text: `annotation not found: ${flags.id}` };
    return { ok: true, text: `resolved ${flags.id}` };
  }

  if (action === "archive") {
    const flags = parseFlags(rest);
    if (!flags.id) return { ok: false, text: "archive requires --id <id>" };
    const ok = archiveAnnotation(flags.id);
    if (!ok) return { ok: false, text: `annotation not found: ${flags.id}` };
    return { ok: true, text: `archived ${flags.id}` };
  }

  if (action === "clear") {
    const n = clearAnnotations(currentSessionId(explicitSessionId));
    return { ok: true, text: `removed ${n} annotation(s)` };
  }

  return { ok: false, text: "usage: " + ANNOTATIONS_HELP };
}
