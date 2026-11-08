// Shared test teardown: removes a test tmp directory with the ENOTEMPTY retry
// policy. The learner/consolidation background writers (and interpreter
// teardown) can still hold a file open for a few ms when a suite ends, which
// used to surface as a flaky ENOTEMPTY from fs.rmSync on a non-empty tmpdir;
// the bounded retries absorb that race instead of stripping `maxRetries` churn
// into every suite.
import * as fs from "node:fs";

/** Options mirror fs.rmSync; the defaults carry the suite-wide retry policy. */
export interface RmrfOptions {
  recursive?: boolean;
  force?: boolean;
  maxRetries?: number;
  retryDelay?: number;
}

export function rmrf(path: string, opts: RmrfOptions = {}): void {
  fs.rmSync(path, {
    recursive: true,
    force: true,
    maxRetries: opts.maxRetries ?? 30,
    retryDelay: opts.retryDelay ?? 200,
  });
}
