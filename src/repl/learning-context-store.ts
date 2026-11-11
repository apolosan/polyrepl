// src/repl/learning-context-store.ts
//
// RF-NARR-OVERLAP-01: the DISK source of the [CONTEXT] of turn N-1.
//
// The pre-script [SITUATION] must never make a serialized REPL round-trip
// (acceptance A18), so the rolling general is persisted to a language-agnostic
// sidecar after every successful context chain and read back from disk at turn
// entry. Turn 0 (no sidecar) reads null — the situation then carries the
// script only. Both directions NEVER throw: observability state, not contract.
import * as fs from "node:fs";
import * as path from "node:path";

/** Project-relative location of the persisted general context. */
export const LAST_CONTEXT_REL = path.join(".agent", "learning", "last-context.json");

/** Persist the new general for the NEXT turn's pre-script situation (atomic). */
export function writeLastGeneral(projectRoot: string, general: string, turn: number): void {
  try {
    const target = path.join(projectRoot, LAST_CONTEXT_REL);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ general, turn, ts: new Date().toISOString() }));
    fs.renameSync(tmp, target);
    try {
      fs.chmodSync(target, 0o600);
    } catch {
      /* best effort (non-POSIX filesystems) */
    }
  } catch {
    /* observability never breaks the turn */
  }
}

/** Read the persisted general of turn N-1; null when absent or corrupt. */
export function readLastGeneral(projectRoot: string): { general: string; turn: number } | null {
  try {
    const raw = fs.readFileSync(path.join(projectRoot, LAST_CONTEXT_REL), "utf8");
    const data = JSON.parse(raw) as { general?: unknown; turn?: unknown };
    if (typeof data.general !== "string" || data.general.trim() === "") return null;
    const turn =
      typeof data.turn === "number" && Number.isFinite(data.turn) ? Math.trunc(data.turn) : 0;
    return { general: data.general, turn };
  } catch {
    return null;
  }
}
