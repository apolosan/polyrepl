import type { ClmSessionContext } from "./session-id.js";
import { type AnnotationType } from "./annotation-store.js";
export interface LiveContextRecallResult {
    content: Array<{
        type: "text";
        text: string;
    }>;
    details?: Record<string, unknown>;
}
export declare const liveContextRecallTool: {
    name: string;
    label: string;
    description: string;
    parameters: import("@sinclair/typebox").TUnion<[import("@sinclair/typebox").TObject<{
        action: import("@sinclair/typebox").TLiteral<"get">;
        id: import("@sinclair/typebox").TString;
    }>, import("@sinclair/typebox").TObject<{
        action: import("@sinclair/typebox").TLiteral<"list">;
        type: import("@sinclair/typebox").TOptional<import("@sinclair/typebox").TUnion<import("@sinclair/typebox").TLiteral<AnnotationType>[]>>;
        block_id: import("@sinclair/typebox").TOptional<import("@sinclair/typebox").TString>;
        include_resolved: import("@sinclair/typebox").TOptional<import("@sinclair/typebox").TBoolean>;
    }>]>;
    execute(_id: string, params: any, ctx?: ClmSessionContext): Promise<LiveContextRecallResult>;
};
