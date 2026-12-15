/**
 * RF-ANY-11: no error text ever exceeds this bound.
 */
export declare const MAX_ERROR_TEXT_CHARS = 500;
/** Clamp free text (a runtime message) to `MAX_ERROR_TEXT_CHARS` characters. */
export declare function clampErrorText(text: string, max?: number): string;
/**
 * Message of an unknown thrown value, clamped. `e.message` can be an
 * interpolated OS/interpreter error of unbounded size, so it never reaches an
 * envelope raw.
 */
export declare function describeError(err: unknown, max?: number): string;
export interface CappedText {
    /** Text to hand the model: the (possibly truncated) envelope. */
    text: string;
    truncated: boolean;
    /** Where the untruncated envelope was written, when truncation happened. */
    fullPath?: string;
}
/**
 * Apply the RF-04 gate to a completed envelope. The full envelope is written to
 * `<projectRoot>/.agent/last-full-output.log` before truncating, so the model can
 * always recover the tail it did not receive.
 */
export declare function capModelText(envelope: string, projectRoot: string): CappedText;
