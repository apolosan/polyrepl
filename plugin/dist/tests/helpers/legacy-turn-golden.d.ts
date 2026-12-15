export declare const GOLDEN_DIR: string;
/** Host facts only (versions, temp roots): a Node/polyrepl upgrade must not fail the golden. */
export declare const normalize: (text: string, root: string) => string;
export interface Captured {
    contract: "resolved" | "rejected";
    body: string;
    details?: Record<string, unknown>;
}
export declare function captureTurn(tool: {
    execute: unknown;
}, params: Record<string, unknown>, root: string, extra?: () => string): Promise<Captured>;
/** Compare against the committed golden; UPDATE_GOLDEN=1 (re)captures it from the CURRENT code. */
export declare function expectGolden(name: string, c: Captured): {
    expected: string;
    actual: string;
};
