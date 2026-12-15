// src/clm/live-context-recall.ts
// RF-CLM-021: live_context_recall tool. Retrieves annotations by id or filter.
import { Type } from "@sinclair/typebox";
import { isClmEnabled } from "./config.js";
import { resolveClmAnnotationSession } from "./session-id.js";
import { getAnnotation, listAnnotations, ANNOTATION_TYPES, } from "./annotation-store.js";
const OpSchema = Type.Union([
    Type.Object({ action: Type.Literal("get"), id: Type.String() }),
    Type.Object({ action: Type.Literal("list"),
        type: Type.Optional(Type.Union(ANNOTATION_TYPES.map((t) => Type.Literal(t)))),
        block_id: Type.Optional(Type.String()),
        include_resolved: Type.Optional(Type.Boolean()) }),
]);
export const liveContextRecallTool = {
    name: "live_context_recall",
    label: "Live Context Recall",
    description: "Recall annotations from the live context by id or by filter (block_id, type). " +
        "Returns the full annotation body so the calling LLM can re-incorporate prior context.",
    parameters: OpSchema,
    async execute(_id, params, ctx) {
        if (!isClmEnabled()) {
            return { content: [{ type: "text", text: "POLYREPL_CLM is off." }] };
        }
        const sessionId = resolveClmAnnotationSession(ctx);
        if (params.action === "get") {
            const a = getAnnotation(params.id);
            if (!a) {
                return { content: [{ type: "text", text: "null" }], details: { found: false } };
            }
            return {
                content: [{ type: "text", text: JSON.stringify(a) }],
                details: { found: true, id: a.id },
            };
        }
        if (params.action === "list") {
            const includeResolved = !!params.include_resolved;
            const all = listAnnotations(sessionId, { includeResolved });
            const list = all.filter((a) => {
                if (params.block_id && a.blockId !== params.block_id)
                    return false;
                if (params.type && a.type !== params.type)
                    return false;
                return true;
            });
            return {
                content: [{ type: "text", text: JSON.stringify(list) }],
                details: { count: list.length },
            };
        }
        return { content: [{ type: "text", text: "unknown action" }] };
    },
};
