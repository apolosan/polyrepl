export { makeClmAnnotationId, resolveClmAnnotationSession } from "./session-id.js";
export interface CommandResult {
    ok: boolean;
    text: string;
}
export declare let ANNOTATIONS_HELP: string;
export declare function runAnnotationsCommand(args: string, explicitSessionId?: string): CommandResult;
