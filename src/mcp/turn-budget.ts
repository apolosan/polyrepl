// src/mcp/turn-budget.ts
//
// RF-NMCP-020: ONE MCP tool execution per polyrepl invocation.
//
// Policy Boundary (Proxy/Guard) in front of McpManager.call(): the manager is
// the single choke point every execution path converges on (REPL host-call
// channel for Lua/Python/JS, sub-LLM `mcp_call` hooks, normalized-name calls
// and the one-shot CLI shim used by shell), so the allowance is enforced once,
// where it cannot be bypassed by a second surface.
//
// Scope: one polyrepl tool invocation. Discovery (servers/tools/tools-list)
// is free; only `tools/call` consumes the slot. A FAILED execution still burns
// the slot — the agent must wait for the next polyrepl execution instead of
// retrying in the same turn. RF-NMCP-028 (amends RF-NMCP-020): the ONE exception
// is a dispatch that failed BEFORE `tools/call` was sent (spawn/connect/list);
// it provably executed nothing, so the manager refunds via `refundMcpTurnCall`.
//
// Cross-process: the shell backend runs `bun dist/mcp/cli.js` (a fresh process
// per call), so an in-memory counter would reset every call. The allowance is
// therefore a per-turn marker file created with `wx` (atomic): whichever
// process creates it wins the single slot. The marker lives under
// `<projectRoot>/.agent/mcp/turns/<turn-id>.used` and is removed by
// `endMcpTurn()` in a finally block.
//
// Design note (documented for the design-patterns gate): Proxy/Guard over a
// token-bucket Strategy — the policy is binary and fixed at one call, so a
// strategy object would be speculative generality (YAGNI).

import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";

/** RF-NMCP-020: hard allowance per polyrepl execution. */
export const MCP_CALLS_PER_TURN = 1;
/** Env-var prefix for per-family allowances (F-SUBSYS-P3-01 safe part). */
export const TURN_FAMILY_ALLOWANCE_ENV_PREFIX = "POLYREPL_TURN_ALLOWANCE_";
/** Marker suffix; the turn id is the base name. */
export const TURN_MARKER_SUFFIX = ".used";
/** Orphan markers (crashed hosts) are swept after this TTL. */
export const TURN_MARKER_TTL_MS = 6 * 60 * 60 * 1000;
/** Env vars carried to the out-of-process CLI shim. */
export const TURN_ENV_ID = "POLYREPL_MCP_TURN_ID";
export const TURN_ENV_DIR = "POLYREPL_MCP_TURN_DIR";

const PRUNE_INTERVAL_MS = 10 * 60 * 1000;

export interface McpTurnBudget {
  readonly id: string;
  readonly dir: string;
}

export type McpTurnConsume =
  | { ok: true }
  | { ok: false; reason: "exhausted" | "unavailable"; message: string };

interface ActiveTurn extends McpTurnBudget {
  depth: number;
}

let active: ActiveTurn | null = null;
let lastPruneAt = 0;

function exhaustedMessage(): string {
  return (
    `MCP call budget exhausted: this polyrepl execution allows exactly ${MCP_CALLS_PER_TURN} MCP tool call. ` +
    "Wait for the next polyrepl execution before calling another MCP tool."
  );
}

function unavailableMessage(reason: string): string {
  return (
    `MCP call budget unavailable for this polyrepl execution (${reason}); the tool was not executed. ` +
    "Retry on the next polyrepl execution."
  );
}

export function turnFamilyAllowance(family: string): number {
  const key = `${TURN_FAMILY_ALLOWANCE_ENV_PREFIX}${family.toUpperCase()}`;
  const raw = process.env[key];
  if (raw === undefined) {
    if (family.toLowerCase() === "mcp") return MCP_CALLS_PER_TURN;
    return Number.POSITIVE_INFINITY;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return Number.POSITIVE_INFINITY;
  return parsed;
}

/** `<projectRoot>/.agent/mcp/turns` — shared by every process of the project. */
export function turnDirFor(projectRoot: string): string {
  return path.join(projectRoot, ".agent", "mcp", "turns");
}

export function turnMarkerPath(turn: McpTurnBudget): string {
  return path.join(turn.dir, turn.id + TURN_MARKER_SUFFIX);
}

/**
 * Open the budget for one polyrepl invocation. Re-entrant: a nested begin
 * (polyrepl -> delegate, or a nested tool call) returns the SAME budget and
 * never refills the allowance. Only the outermost `endMcpTurn` closes it.
 */
export function beginMcpTurn(opts: { projectRoot: string; id?: string }): McpTurnBudget {
  if (active) {
    active.depth += 1;
    return active;
  }
  const turn: ActiveTurn = {
    id: opts.id ?? randomUUID(),
    dir: turnDirFor(opts.projectRoot),
    depth: 1,
  };
  active = turn;
  return turn;
}

export function currentMcpTurn(): McpTurnBudget | null {
  return active;
}

/**
 * Close the budget. Identity-checked: a late `end` from a turn that was
 * already replaced can never clear the live turn's marker.
 */
export function endMcpTurn(turn: McpTurnBudget): void {
  if (!active || (active as McpTurnBudget) !== turn) return;
  active.depth -= 1;
  if (active.depth > 0) return;
  const markerDir = active.dir;
  const id = active.id;
  active = null;
  try {
    const entries = fs.readdirSync(markerDir);
    for (const entry of entries) {
      if (entry === id + TURN_MARKER_SUFFIX || entry.startsWith(id + ".")) {
        fs.rmSync(path.join(markerDir, entry), { force: true });
      }
    }
  } catch {
    /* cleanup is best-effort — never break the turn */
  }
}

/** Test isolation: forget the active turn and the prune throttle. */
export function resetMcpTurnForTests(): void {
  active = null;
  lastPruneAt = 0;
}

function envTurn(): McpTurnBudget | null {
  const id = process.env[TURN_ENV_ID];
  const dir = process.env[TURN_ENV_DIR];
  return id && dir ? { id, dir } : null;
}

function pruneStaleMarkers(dir: string): void {
  const now = Date.now();
  if (now - lastPruneAt < PRUNE_INTERVAL_MS) return;
  lastPruneAt = now;
  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.endsWith(TURN_MARKER_SUFFIX)) continue;
    const file = path.join(dir, entry);
    try {
      if (now - fs.statSync(file).mtimeMs > TURN_MARKER_TTL_MS) fs.rmSync(file, { force: true });
    } catch {
      /* a concurrent removal is fine */
    }
  }
}

/**
 * Consume the single slot of the current turn. Returns `{ok:true}` when no
 * polyrepl turn is active (legacy behavior for direct manager consumers).
 * Fails CLOSED when the ledger cannot be written: a policy limit that silently
 * degrades to unlimited is worse than a refused call.
 */
export function consumeTurnCall(family: string = "mcp", explicitTurn?: McpTurnBudget | null): McpTurnConsume {
  // RF-CONF-10: the broker receives the turn with the request (one process serves several
  // pi sessions), so an explicit turn wins over the module state and the process env.
  const turn = explicitTurn ?? active ?? envTurn();
  if (!turn) return { ok: true };
  const normalizedFamily = family || "mcp";
  const isMcp = normalizedFamily.toLowerCase() === "mcp";
  const allowance = turnFamilyAllowance(normalizedFamily);

  // Unconfigured families are unlimited and touch no ledger (public contract unchanged).
  if (!Number.isFinite(allowance)) {
    return { ok: true };
  }

  // The directory failure must NOT be confused with "the marker already exists":
  // mkdirSync on a path that is a FILE also reports EEXIST, and that is an
  // unavailable ledger (fail closed), not an exhausted budget.
  try {
    fs.mkdirSync(turn.dir, { recursive: true, mode: 0o700 });
  } catch (err) {
    return {
      ok: false,
      reason: "unavailable",
      message: unavailableMessage(err instanceof Error ? err.message : String(err)),
    };
  }
  pruneStaleMarkers(turn.dir);

  if (isMcp) {
    try {
      fs.writeFileSync(turnMarkerPath(turn), turn.id, { flag: "wx", mode: 0o600 });
      return { ok: true };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") {
        return {
          ok: false,
          reason: "exhausted",
          message:
            `MCP call budget exhausted: this polyrepl execution allows exactly ${allowance} MCP tool call. ` +
            "Wait for the next polyrepl execution before calling another MCP tool.",
        };
      }
      return {
        ok: false,
        reason: "unavailable",
        message: unavailableMessage(err instanceof Error ? err.message : String(err)),
      };
    }
  }

  // Generic family: indexed markers so the allowance can exceed one.
  const prefix = `${turn.id}.${normalizedFamily}.`;
  let used = 0;
  try {
    const entries = fs.readdirSync(turn.dir);
    for (const entry of entries) {
      if (entry.startsWith(prefix) && entry.endsWith(TURN_MARKER_SUFFIX)) used += 1;
    }
  } catch {
    /* ignore */
  }
  if (used >= allowance) {
    return {
      ok: false,
      reason: "exhausted",
      message:
        `${normalizedFamily} call budget exhausted: this polyrepl execution allows exactly ${allowance} ${normalizedFamily} tool call(s). ` +
        "Wait for the next polyrepl execution before calling another tool.",
    };
  }
  const marker = path.join(turn.dir, `${prefix}${used}${TURN_MARKER_SUFFIX}`);
  try {
    fs.writeFileSync(marker, turn.id, { flag: "wx", mode: 0o600 });
    return { ok: true };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") {
      return {
        ok: false,
        reason: "exhausted",
        message:
          `${normalizedFamily} call budget exhausted: this polyrepl execution allows exactly ${allowance} ${normalizedFamily} tool call(s). ` +
          "Wait for the next polyrepl execution before calling another tool.",
      };
    }
    return {
      ok: false,
      reason: "unavailable",
      message: unavailableMessage(err instanceof Error ? err.message : String(err)),
    };
  }
}

export function consumeMcpTurnCall(explicitTurn?: McpTurnBudget | null): McpTurnConsume {
  return consumeTurnCall("mcp", explicitTurn);
}

/**
 * RF-NMCP-028: give the slot back after a dispatch that never sent `tools/call`.
 * Removes only THIS turn's marker; idempotent (a second refund finds no marker and
 * returns false), so a refund can never raise the allowance above one.
 */
export function refundMcpTurnCall(explicitTurn?: McpTurnBudget | null): boolean {
  const turn = explicitTurn ?? active ?? envTurn();
  if (!turn) return false;
  try {
    fs.unlinkSync(turnMarkerPath(turn));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// F-SUBSYS-P3-01 (safe part): generic, family-agnostic aliases so other tool
// families can opt into the SAME per-turn budget without a new module. The
// actual call-site integration in src/tools/** is NOT DONE here: those files
// are owned by other agents and changing them would alter the public tool
// contract (see deliverable). The marker file / on-disk ledger is already
// family-agnostic (turns/<id>.used).
// ---------------------------------------------------------------------------
// consumeTurnCall is defined above (family-aware).
export const resetTurnForTests = resetMcpTurnForTests;
