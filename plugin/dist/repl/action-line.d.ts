export interface ActionLineInput {
    label: string;
    ok: boolean;
    inputBytes: number;
    outputBytes: number;
    durationMs: number;
}
/** RF-ACTION-TPUT-02: adaptive unit, 1 KB = 1024 B; B/s whole, others 2 decimals; GB/s is the cap. */
export declare function formatThroughput(bytesPerSec: number): string;
/** Throughput = INPUT bytes / execution time; omitted when time is not positive-finite. */
export declare function formatActionLine(a: ActionLineInput): string;
