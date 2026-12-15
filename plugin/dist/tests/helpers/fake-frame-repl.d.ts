export type FakeStep = {
    text: string;
    repeat?: number;
} | {
    bytes: number[];
} | {
    sleep: number;
};
export interface FakeCommand {
    steps: FakeStep[];
}
/** Writes the fake interpreter into a fresh temp dir and returns its executable path. */
export declare function writeFakeFrameRepl(): string;
/** Encodes a command as the turn's code (the host prepends its own MCP prelude lines). */
export declare function fakeCode(...steps: FakeStep[]): string;
