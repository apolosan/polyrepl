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
//
// The gate state lives in src/repl/helper-catalog.ts (one module for everything the model is
// told about helpers, which keeps the extension's static graph within RF-WASM-01's budget);
// this file re-exports it so existing importers share the SAME state.
export { setHelpersSectionVisible, consumeHelpersSection, resetHelpersGateForTests } from "./helper-catalog.js";
