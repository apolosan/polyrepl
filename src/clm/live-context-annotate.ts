// src/clm/live-context-annotate.ts
// RF-CLM-020: live_context_annotate tool. Creates/lists/resolves annotations on
// blocks of the mirrored conversation context.
import { Type } from "@sinclair/typebox";
import { isClmEnabled } from "./config.js";
import { resolveClmSessionId, type ClmSessionContext } from "./session-id.js";
import {
  addAnnotation,
  listAnnotations,
  listAnnotationsByBlock,
  listAnnotationsByType,
  resolveAnnotation,
  type Annotation,
  type AnnotationType,
  ANNOTATION_TYPES,
} from "./annotation-store.js";

const OpSchema = Type.Union([
  Type.Object({ action: Type.Literal("create"),
    block_id: Type.String(), type: Type.Union(ANNOTATION_TYPES.map((t) => Type.Literal(t))),
    title: Type.String(), body: Type.String() }),
  Type.Object({ action: Type.Literal("list"),
    type: Type.Optional(Type.Union(ANNOTATION_TYPES.map((t) => Type.Literal(t)))),
    block_id: Type.Optional(Type.String()),
    include_resolved: Type.Optional(Type.Boolean()) }),
  Type.Object({ action: Type.Literal("resolve"), id: Type.String() }),
]);

export interface LiveContextAnnotateResult {
  content: Array<{ type: "text"; text: string }>;
  details?: Record<string, unknown>;
}

function currentSessionId(ctx?: ClmSessionContext): string {
  return resolveClmSessionId(ctx);
}

function makeId(): string {
  return "a-" + Math.random().toString(36).slice(2, 10) + "-" + Date.now().toString(36);
}

export const liveContextAnnotateTool = {
  name: "live_context_annotate",
  label: "Live Context Annotate",
  description:
    "Create/list/resolve annotations on blocks of the mirrored conversation context. " +
    "Annotations carry pin/continuity/archive metadata and a free-form body. " +
    "Pin: must remain across compactions. Continuity: a thread to follow across turns. " +
    "Archive: a resolved historical note.",
  parameters: OpSchema,
  async execute(_id: string, params: any, ctx?: ClmSessionContext): Promise<LiveContextAnnotateResult> {
    if (!isClmEnabled()) {
      return { content: [{ type: "text" as const, text: "POLYREPL_CLM is off." }] };
    }
    const sessionId = currentSessionId(ctx);
    if (params.action === "create") {
      if (!params.block_id) throw new Error("create requires block_id");
      const type = params.type as AnnotationType;
      const annotation: Annotation = {
        id: makeId(),
        sessionId,
        blockId: params.block_id,
        type,
        title: params.title ?? "",
        body: params.body ?? "",
        createdAt: Date.now(),
      };
      const stored = addAnnotation(annotation);
      return {
        content: [{ type: "text" as const, text: JSON.stringify(stored) }],
        details: { created: true, id: stored.id },
      };
    }
    if (params.action === "list") {
      const includeResolved = !!params.include_resolved;
      let list: Annotation[];
      if (params.block_id) {
        list = listAnnotationsByBlock(sessionId, params.block_id);
        if (includeResolved) {
          // Merge resolved items not in the default set
          const all = listAnnotations(sessionId, { includeResolved: true });
          list = all.filter((a) => a.blockId === params.block_id);
        }
      } else if (params.type) {
        list = listAnnotationsByType(sessionId, params.type);
        if (includeResolved) {
          const all = listAnnotations(sessionId, { includeResolved: true });
          list = all.filter((a) => a.type === params.type);
        }
      } else {
        list = listAnnotations(sessionId, { includeResolved });
      }
      return {
        content: [{ type: "text" as const, text: JSON.stringify(list) }],
        details: { count: list.length },
      };
    }
    if (params.action === "resolve") {
      if (!params.id) throw new Error("resolve requires id");
      const ok = resolveAnnotation(params.id);
      return {
        content: [{ type: "text" as const, text: JSON.stringify({ ok, id: params.id }) }],
        details: { resolved: ok },
      };
    }
    return { content: [{ type: "text" as const, text: "unknown action" }] };
  },
};
