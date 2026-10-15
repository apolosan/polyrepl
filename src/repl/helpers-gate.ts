// src/repl/helpers-gate.ts
//
// RF-67 / RF-HELPERS-ONCE: the ONE-SHOT [HELPERS] catalog gate, SESSION-scoped.
//
// Before this module existed each surface kept its own private flag:
//   - src/tools/polyrepl.ts  defined a flag that `src/index.ts` re-armed on
//     session_start / session_compact but NOBODY ever consumed (dead code);
//   - src/tools/luarepl.ts, src/tools/pyrepl.ts and src/tools/jsrepl.ts kept
//     private flags consumed once per PROCESS and never re-armed;
//   - src/tools/juliaRepl.ts and src/tools/sbclRepl.ts had no gate at all, so
//     every Julia/Lisp turn rendered the full catalog.
// The observable bug: the section appeared on every Julia/Lisp call, while for
// the other backends it disappeared forever after the first call of the process
// (even across a new session or after /compact).
//
// This module is the single source of truth. The entry point re-arms it on
// session_start and session_compact (see src/index.ts) and every backend
// consumes it before building its envelope, so the catalog is offered EXACTLY
// ONCE per session regardless of which backend receives the first call and
// regardless of how many backend switches happen mid-session.
//
// Pure in-memory state: no I/O, no clocks. Tests may re-arm explicitly with
// `setHelpersSectionVisible(true)` or `resetHelpersGateForTests()`.

let helpersSectionVisible = true;

/**
 * RF-67: re-arm (true) or disarm (false) the one-shot [HELPERS] section.
 * The pi host calls this on session_start and session_compact; tests call it
 * directly between cases.
 */
export function setHelpersSectionVisible(visible: boolean): void {
  helpersSectionVisible = visible;
}

/**
 * RF-67: consume the gate — true only for the first interaction after arming.
 * The consumer is responsible for actually fetching the catalog; this function
 * only arbitrates WHO renders the section.
 */
export function consumeHelpersSection(): boolean {
  const visible = helpersSectionVisible;
  helpersSectionVisible = false;
  return visible;
}

/** RF-67: test isolation helper — re-arm the gate deterministically. */
export function resetHelpersGateForTests(): void {
  helpersSectionVisible = true;
}
