// src/clm/annotation-commands.ts
// RF-CLM-033 (extended): /polyrepl clm annotations <action> command surface.
// RF-CLM-STD-09: every user-facing string goes through the locale catalogs.
import { t } from "../i18n/index.js";
import { makeClmAnnotationId, resolveClmAnnotationSession } from "./session-id.js";
export { makeClmAnnotationId, resolveClmAnnotationSession } from "./session-id.js";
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

export let ANNOTATIONS_HELP = t("clm.annotations.help");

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
    // Live binding: the exported help always equals the text this call returns (locale may change).
    ANNOTATIONS_HELP = t("clm.annotations.help");
    return { ok: true, text: ANNOTATIONS_HELP };
  }
  const parts = trimmed.split(/\s+/);
  const action = parts[0]!;
  const rest = trimmed.slice(action.length).trim();
  const missing = (id: string, vars?: Record<string, string | number>): CommandResult =>
    ({ ok: false, text: t("clm.annotations." + id, vars) });

  if (action === "list") {
    const sessionId = resolveClmAnnotationSession(undefined, explicitSessionId);
    const items = listAnnotations(sessionId, { includeResolved: true, includeArchived: true });
    return { ok: true, text: JSON.stringify(items, null, 2) };
  }

  if (action === "show") {
    const id = parts[1];
    if (!id) return missing("showUsage");
    const a = getAnnotation(id);
    if (!a) return missing("notFound", { id });
    return { ok: true, text: JSON.stringify(a, null, 2) };
  }

  if (action === "create") {
    const flags = parseFlags(rest);
    if (!flags.block) return missing("createRequiresBlock");
    const type = (flags.type ?? "") as AnnotationType;
    if (!ANNOTATION_TYPES.includes(type)) {
      return missing("createRequiresType", { types: ANNOTATION_TYPES.join("|") });
    }
    if (!flags.title) return missing("createRequiresTitle");
    const a: Annotation = {
      id: makeClmAnnotationId(),
      sessionId: resolveClmAnnotationSession(undefined, explicitSessionId),
      blockId: flags.block,
      type,
      title: flags.title,
      body: flags.body ?? "",
      createdAt: Date.now(),
    };
    const stored = addAnnotation(a);
    return { ok: true, text: t("clm.annotations.created", { id: stored.id, type: stored.type, block: stored.blockId }) };
  }

  if (action === "resolve") {
    const flags = parseFlags(rest);
    if (!flags.id) return missing("resolveRequiresId");
    const ok = resolveAnnotation(flags.id);
    if (!ok) return missing("notFound", { id: flags.id });
    return { ok: true, text: t("clm.annotations.resolved", { id: flags.id }) };
  }

  if (action === "archive") {
    const flags = parseFlags(rest);
    if (!flags.id) return missing("archiveRequiresId");
    const ok = archiveAnnotation(flags.id);
    if (!ok) return missing("notFound", { id: flags.id });
    return { ok: true, text: t("clm.annotations.archived", { id: flags.id }) };
  }

  if (action === "clear") {
    const n = clearAnnotations(resolveClmAnnotationSession(undefined, explicitSessionId));
    return { ok: true, text: t("clm.annotations.removed", { n }) };
  }

  return { ok: false, text: t("clm.annotations.usagePrefix") + t("clm.annotations.help") };
}
