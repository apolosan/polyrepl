// RF-WASM-05 — capture the ACTION_LINE golden corpus from the TypeScript SPECIFICATION
// (`src/repl/action-line.ts`), never from the Rust port. Core delegation is forced off.
// Usage: bun run scripts/gen-action-line-golden.ts [--check]  (--check: fail on drift, write nothing)
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { formatActionLine } from "../src/repl/action-line.js";
import { setSyncCoreEnabled } from "../src/wasm/sync-ops.js";
setSyncCoreEnabled(false);
const OUT = resolve(import.meta.dirname, "..", "tests", "fixtures", "wasm-core", "action-line-corpus.json");
const INPUT_BYTES = [0, 1, 40, 1023, 1024, 1048575, 1048576, 1073741823, 5e12, 1e18, -40, 0.5, 1500];
const DURATIONS = [1, 1.5, 3, 10, 1000, 1015, 86400000, 1e-7, 0.5, 0, -5, 123456789.125];
// Rounding ties, unit boundaries, negatives and exponent-form throughput (all at 1000 ms).
const BOUNDARY_BYTES = [
    0.5, 1.5, 2.5, 1023.5, 1023.4999, 1048575.5, 1048575.994, 1048575.995, 1048575.996, 1024.125, 1024.375,
    1152, 2432, 1179648, 3623878656, 1029.12, -0.5, -1.5, -2.5, -1023.5, -1e21, 1e21, 1e22,
];
const inputs = [];
for (const label of ["lisp script", "js script"])
    for (const inputBytes of INPUT_BYTES)
        for (const durationMs of DURATIONS)
            for (const outputBytes of [0, 7])
                for (const ok of [true, false])
                    inputs.push({ label, ok, inputBytes, outputBytes, durationMs });
for (const label of ["shell → ok", "päth · ü", ""])
    for (const outputBytes of [643, 1000000, 2.5])
        inputs.push({ label, ok: true, inputBytes: 40, outputBytes, durationMs: 1015 });
for (const inputBytes of BOUNDARY_BYTES)
    inputs.push({ label: "t", ok: true, inputBytes, outputBytes: 1, durationMs: 1000 });
const cases = inputs.map((input, i) => ({ id: `action-line/${i}`, input, expected: formatActionLine(input) }));
const body = `${JSON.stringify({
    version: 1,
    note: "Golden vectors for ACTION_LINE, captured from src/repl/action-line.ts by scripts/gen-action-line-golden.ts.",
    cases,
}, null, 1)}\n`;
if (process.argv.includes("--check")) {
    if (readFileSync(OUT, "utf8") !== body) {
        process.stderr.write("action-line-corpus.json drifted from the specification\n");
        process.exit(1);
    }
}
else
    writeFileSync(OUT, body);
process.stdout.write(`action-line-corpus.json ${cases.length} cases\n`);
