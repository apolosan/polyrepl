/** Max body size: 50 KB per P-02. */
export declare const MAX_BODY_BYTES: number;
export declare function isFenceInjection(text: string): boolean;
/** Validate a body BEFORE storing it in the mirror or exposing it to a sub-LLM. */
export declare function validateBodySafety(body: string): {
    ok: true;
} | {
    ok: false;
    reason: string;
};
/** Apply secret-redaction to a body before exposing to sub-LLMs. */
export declare function redactBody(body: string): string;
