// Shared test teardown: removes a test tmp directory with the ENOTEMPTY retry
// policy. The learner/consolidation background writers (and interpreter
// teardown) can still hold a file open for a few ms when a suite ends, which
// used to surface as a flaky ENOTEMPTY from fs.rmSync on a non-empty tmpdir;
// the bounded retries absorb that race instead of stripping `maxRetries` churn
// into every suite.
import * as fs from "node:fs";
export function rmrf(path, opts = {}) {
    fs.rmSync(path, {
        recursive: true,
        force: true,
        maxRetries: opts.maxRetries ?? 30,
        retryDelay: opts.retryDelay ?? 200,
    });
}
