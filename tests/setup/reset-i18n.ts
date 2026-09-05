// RNF-08: vitest global setup — locale cache isolation.
//
// The polyrepl extension persists the active UI locale in
// `.agent/polyrepl-state.json`. Tests that don't explicitly care about the
// locale but DO assert against English user-facing strings (e.g. builtin
// toggle messages, helpers preamble) silently inherited pt-br from the
// persisted state file, causing 10 false failures in the full suite.
//
// This setup file runs in EACH test process (vitest's `pool: "forks"`
// already gives us per-file isolation). For every test:
//   1. Clear both the locale cache and the language hint cache.
//   2. Force the locale cache to `en-us` for the current cwd so
//      `recallLocale()` returns en-us regardless of disk state.
//   3. Restore the cache to a clean state after each test.
//
// Tests that explicitly want a non-en-us locale (e.g. the pt-br branch in
// polyrepl-menu.test.ts) call `rememberLocale()` in their own setup; the
// global setup resets + re-sets en-us BEFORE each test, so the cache is
// always in a known state at test entry.

import { beforeEach, afterEach } from "vitest";
import {
  resetLiveLocaleForTests,
  setLiveLocaleForTests,
} from "../../src/i18n/index.js";

beforeEach(() => {
  resetLiveLocaleForTests();
  setLiveLocaleForTests("en-us");
});

afterEach(() => {
  resetLiveLocaleForTests();
});


// F-m-4 / PASSO 8: SKIP_SLOW gate. When `SKIP_SLOW=1` is set in the env,
// slow tests (e.g. polyrepl-tool-queue-integration with cold-boot warm-up)
// should be skipped via `it.runIf(!SKIP_SLOW)`. Exported as a named constant
// so test files can reference it without re-reading process.env.
export const SKIP_SLOW: boolean = process.env.SKIP_SLOW === "1";
