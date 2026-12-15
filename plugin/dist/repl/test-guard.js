// src/repl/test-guard.ts
//
// RF-3286..RF-3290, RNF-3281 - test executor refusal guard.
//
// The turn is refused when code contains a known test runner invocation
// (vitest, bun test, pytest, cargo test, go test, jest) NOT wrapped in
// helpers.test.run. The refusal message teaches the correct helper.
// False positive/negative table from PLAN_ASYNC_MODE §5.3 is implemented here.
/** Known test runner patterns - each is a RegExp that matches a CALL, not a bare word. */
export const TEST_EXECUTOR_PATTERNS = [
    // vitest: vitest.run(), vitest run, npx vitest, $`vitest ...`
    /\bvitest\s*\.\s*run\s*\(/,
    /\bvitest\s+run\b/,
    /\bnpx\s+vitest\b/,
    /\$`[^`]*\bvitest\s+run\b/,
    /\bawait\s+vitest\s*\.\s*run\s*\(/,
    // bun test: bun.test(), bun test, $`bun test ...`
    /\bbun\s*\.\s*test\s*\(/,
    /\bbun\s+test\b/,
    /\$`[^`]*\bbun\s+test\b/,
    /\bawait\s+bun\s*\.\s*test\s*\(/,
    // pytest: pytest.main(), pytest, python -m pytest
    /\bpytest\s*\.\s*main\s*\(/,
    /\bpytest\b/,
    /\bpython\s+-m\s+pytest\b/,
    // cargo test: cargo.test(), cargo test
    /\bcargo\s*\.\s*test\s*\(/,
    /\bcargo\s+test\b/,
    // go test: go.test(), go test
    /\bgo\s*\.\s*test\s*\(/,
    /\bgo\s+test\b/,
    // jest: jest.run(), jest, npx jest
    /\bjest\s*\.\s*run\s*\(/,
    /\bjest\b/,
    /\bnpx\s+jest\b/,
];
/** Helper call pattern - if the code contains this, it's the safe path. */
const HELPER_TEST_RUN = /helpers\s*\.\s*test\s*\.\s*run\s*\(/;
/** Strip JS/TS comments and string literals to avoid false positives inside them. */
function stripCommentsAndStrings(code) {
    let out = "";
    let i = 0;
    let inSingleQuote = false;
    let inDoubleQuote = false;
    let inTemplate = false;
    let inLineComment = false;
    let inBlockComment = false;
    while (i < code.length) {
        const ch = code[i];
        const next = code[i + 1];
        if (inLineComment) {
            if (ch === "\n") {
                inLineComment = false;
                out += ch;
            }
            i += 1;
            continue;
        }
        if (inBlockComment) {
            if (ch === "*" && next === "/") {
                inBlockComment = false;
                i += 2;
                continue;
            }
            i += 1;
            continue;
        }
        // Quoted literals are data: blank their contents. Templates stay, since $`...` runs a command.
        if (inSingleQuote) {
            if (ch === "\'" && code[i - 1] !== "\\") {
                inSingleQuote = false;
                out += ch;
            }
            else
                out += " ";
            i += 1;
            continue;
        }
        if (inDoubleQuote) {
            if (ch === "\"" && code[i - 1] !== "\\") {
                inDoubleQuote = false;
                out += ch;
            }
            else
                out += " ";
            i += 1;
            continue;
        }
        if (inTemplate) {
            out += ch;
            if (ch === "`" && code[i - 1] !== "\\")
                inTemplate = false;
            i += 1;
            continue;
        }
        if (ch === "/" && next === "/") {
            inLineComment = true;
            i += 2;
            continue;
        }
        if (ch === "/" && next === "*") {
            inBlockComment = true;
            i += 2;
            continue;
        }
        if (ch === "\'") {
            inSingleQuote = true;
            out += ch;
            i += 1;
            continue;
        }
        if (ch === "\"") {
            inDoubleQuote = true;
            out += ch;
            i += 1;
            continue;
        }
        if (ch === "`") {
            inTemplate = true;
            out += ch;
            i += 1;
            continue;
        }
        out += ch;
        i += 1;
    }
    return out;
}
/**
 * RF-3286..RF-3290: returns true iff the code contains a raw test executor call
 * NOT wrapped in helpers.test.run.
 */
export function isTestExecutorCall(code) {
    return findTestExecutorCall(code) !== null;
}
/** RF-ASYNC-09: the matched raw test-runner invocation, or null (feeds the refusal message). */
export function findTestExecutorCall(code) {
    if (!code || typeof code !== "string")
        return null;
    const stripped = stripCommentsAndStrings(code);
    if (HELPER_TEST_RUN.test(stripped))
        return null;
    for (const pattern of TEST_EXECUTOR_PATTERNS) {
        const match = pattern.exec(stripped);
        if (match)
            return match[0].replace(/^\$`/, "");
    }
    return null;
}
/**
 * Builds the teaching refusal message.
 */
export function buildRefusalMessage(detected) {
    return `Test executor detected (${detected}); use helpers.test.run(command) to run tests asynchronously.`;
}
