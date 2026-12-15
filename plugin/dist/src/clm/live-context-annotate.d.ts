import type { ClmSessionContext } from "./session-id.js";
import { type AnnotationType } from "./annotation-store.js";
export interface LiveContextAnnotateResult {
    content: Array<{
        type: "text";
        text: string;
    }>;
    details?: Record<string, unknown>;
}
export declare const liveContextAnnotateTool: {
    name: string;
    label: string;
    description: string;
    parameters: import("@sinclair/typebox").TUnion<[import("@sinclair/typebox").TObject<{
        action: import("@sinclair/typebox").TLiteral<"create">;
        block_id: import("@sinclair/typebox").TString;
        type: import("@sinclair/typebox").TUnion<import("@sinclair/typebox").TLiteral<AnnotationType>[]>;
        title: import("@sinclair/typebox").TString;
        body: import("@sinclair/typebox").TString;
    }>, import("@sinclair/typebox").TObject<{
        action: import("@sinclair/typebox").TLiteral<"list">;
        type: import("@sinclair/typebox").TOptional<import("@sinclair/typebox").TUnion<import("@sinclair/typebox").TLiteral<AnnotationType>[]>>;
        block_id: import("@sinclair/typebox").TOptional<import("@sinclair/typebox").TString>;
        include_resolved: import("@sinclair/typebox").TOptional<import("@sinclair/typebox").TBoolean>;
    }>, import("@sinclair/typebox").TObject<{
        action: import("@sinclair/typebox").TLiteral<"resolve">;
        id: import("@sinclair/typebox").TString;
    }>]>;
    execute(_id: string, params: any, ctx?: ClmSessionContext): Promise<LiveContextAnnotateResult>;
};
