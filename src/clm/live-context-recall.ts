// src/clm/live-context-recall.ts
// RF-CLM-021: live_context_recall tool. Retrieves annotations by id or filter.
import { Type } from "@sinclair/typebox";
import { isClmEnabled } from "./config.js";
import { resolveClmSessionId, type ClmSessionContext } from "./session-id.js";
import {
  getAnnotation,
  listAnnotations,
  type Annotation,
  type AnnotationType,
  ANNOTATION_TYPES,
} from "./annotation-store.js";

const OpSchema = Type.Union([
  Type.Object({ action: Type.Literal("get"), id: Type.String() }),
  Type.Object({ action: Type.Literal("list"),
    type: Type.Optional(Type.Union(ANNOTATION_TYPES.map((t) => Type.Literal(t)))),
    block_id: Type.Optional(Type.String()),
    include_resolved: Type.Optional(Type.Boolean()) }),
]);

export interface LiveContextRecallResult {
  content: Array<{ type: "text"; text: string }>;
  details?: Record<string, unknown>;
}

function currentSessionId(ctx?: ClmSessionContext): string {
  return resolveClmSessionId(ctx);
}

export const liveContextRecallTool = {
  name: "live_context_recall",
  label: "Live Context Recall",
  description:
    "Recall annotations from the live context by id or by filter (block_id, type). " +
    "Returns the full annotation body so the calling LLM can re-incorporate prior context.",
  parameters: OpSchema,
  async execute(_id: string, params: any, ctx?: ClmSessionContext): Promise<LiveContextRecallResult> {
    if (!isClmEnabled()) {
      return { content: [{ type: "text" as const, text: "POLYREPL_CLM is off." }] };
    }
    const sessionId = currentSessionId(ctx);
    if (params.action === "get") {
      const a = getAnnotation(params.id);
      if (!a) {
        return { content: [{ type: "text" as const, text: "null" }], details: { found: false } };
      }
      return {
        content: [{ type: "text" as const, text: JSON.stringify(a) }],
        details: { found: true, id: a.id },
      };
    }
    if (params.action === "list") {
      const includeResolved = !!params.include_resolved;
      const all = listAnnotations(sessionId, { includeResolved });
      const list = all.filter((a: Annotation) => {
        if (params.block_id && a.blockId !== params.block_id) return false;
        if (params.type && a.type !== (params.type as AnnotationType)) return false;
        return true;
      });
      return {
        content: [{ type: "text" as const, text: JSON.stringify(list) }],
        details: { count: list.length },
      };
    }
    return { content: [{ type: "text" as const, text: "unknown action" }] };
  },
};
