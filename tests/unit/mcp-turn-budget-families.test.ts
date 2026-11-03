/**
 * tests/unit/mcp-turn-budget-families.test.ts
 *
 * RF-NMCP-024 — F-SUBSYS-P3-01: the per-turn ledger was hardcoded to the MCP
 * family, so shell/python/lua/js/julia/lisp calls had nothing to bind to. The
 * delivered contract: the SAME turn ledger serves every tool family, MCP keeps
 * its shipped single slot, non-MCP families stay unlimited by default (no change
 * to the public tool contract) yet become enforceable through a documented
 * per-family allowance, and every family is fail-closed on an unusable ledger.
 *
 * The family-aware surface is resolved through a small shim so that the test
 * fails on an ASSERTION (never on a module-evaluation error) when the surface is
 * missing: a missing export degrades to "denied", which every case then flags.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as turnBudget from "../../src/mcp/turn-budget.js";

interface TurnConsumeResult {
  ok: boolean;
  reason?: "exhausted" | "unavailable";
  message?: string;
}

const surface = turnBudget as unknown as {
  consumeTurnCall?: (family: string) => TurnConsumeResult;
  turnFamilyAllowance?: (family: string) => number;
  TURN_FAMILY_ALLOWANCE_ENV_PREFIX?: string;
};

const ENV_PREFIX = surface.TURN_FAMILY_ALLOWANCE_ENV_PREFIX ?? "POLYREPL_TURN_ALLOWANCE_";

/** Missing export degrades to a refusal, so the failure is an assertion. */
function consumeTurnCall(family: string): TurnConsumeResult {
  const fn = surface.consumeTurnCall;
  if (typeof fn !== "function") return { ok: false, reason: "unavailable", message: "consumeTurnCall is not exported" };
  return fn(family);
}

function turnFamilyAllowance(family: string): number {
  const fn = surface.turnFamilyAllowance;
  if (typeof fn !== "function") return Number.NaN; // no family-aware allowance at all
  return fn(family);
}

let root = "";
const envKeys: string[] = [];

function setAllowance(family: string, value: string): void {
  const key = `${ENV_PREFIX}${family.toUpperCase()}`;
  envKeys.push(key);
  process.env[key] = value;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpturn-fam-"));
  turnBudget.resetMcpTurnForTests();
});

afterEach(() => {
  turnBudget.resetMcpTurnForTests();
  for (const key of envKeys.splice(0)) delete process.env[key];
  fs.rmSync(root, { recursive: true, force: true });
});

describe("RF-NMCP-024: the per-turn ledger is not MCP-only", () => {
  it("RF-NMCP-024: a shell allowance is enforced through the same turn ledger and message style", () => {
    setAllowance("shell", "2");
    const turn = turnBudget.beginMcpTurn({ projectRoot: root, id: "fam-shell" });

    expect(consumeTurnCall("shell").ok).toBe(true);
    expect(consumeTurnCall("shell").ok).toBe(true);
    const denied = consumeTurnCall("shell");
    expect(denied.ok).toBe(false);
    expect(denied.reason).toBe("exhausted");
    expect(denied.message).toMatch(/shell/);
    expect(denied.message).toMatch(/\b2\b/);
    expect(denied.message).toMatch(/next polyrepl execution/i);
    turnBudget.endMcpTurn(turn);
  });

  it("RF-NMCP-024: the MCP slot and a family slot are independent but share ONE turn id", () => {
    setAllowance("python", "1");
    const turn = turnBudget.beginMcpTurn({ projectRoot: root, id: "fam-shared" });

    expect(turnBudget.consumeMcpTurnCall().ok).toBe(true);
    expect(consumeTurnCall("python").ok).toBe(true);
    expect(turnBudget.consumeMcpTurnCall().ok).toBe(false);
    expect(consumeTurnCall("python").ok).toBe(false);

    const markers = fs.readdirSync(turnBudget.turnDirFor(root)).sort();
    expect(markers).toContain("fam-shared.used");
    expect(markers.some((name) => name.startsWith("fam-shared.python."))).toBe(true);
    turnBudget.endMcpTurn(turn);
  });

  it("RF-NMCP-024: an unconfigured family stays unlimited and writes nothing (public contract unchanged)", () => {
    const turn = turnBudget.beginMcpTurn({ projectRoot: root, id: "fam-free" });
    for (let i = 0; i < 5; i += 1) expect(consumeTurnCall("lisp").ok).toBe(true);
    expect(fs.existsSync(turnBudget.turnDirFor(root))).toBe(false);
    turnBudget.endMcpTurn(turn);
  });

  it("RF-NMCP-024: an invalid allowance value falls back to unlimited instead of locking the family out", () => {
    setAllowance("julia", "not-a-number");
    expect(turnFamilyAllowance("julia")).toBe(Number.POSITIVE_INFINITY);
    const turn = turnBudget.beginMcpTurn({ projectRoot: root, id: "fam-invalid" });
    for (let i = 0; i < 3; i += 1) expect(consumeTurnCall("julia").ok).toBe(true);
    turnBudget.endMcpTurn(turn);
  });

  it("RF-NMCP-024: an unusable ledger denies a non-MCP call too (fail-closed for every family)", () => {
    setAllowance("shell", "1");
    fs.mkdirSync(path.join(root, ".agent", "mcp"), { recursive: true });
    fs.writeFileSync(path.join(root, ".agent", "mcp", "turns"), "not a directory");

    turnBudget.beginMcpTurn({ projectRoot: root, id: "fam-blocked" });
    const denied = consumeTurnCall("shell");
    expect(denied.ok).toBe(false);
    expect(denied.reason).toBe("unavailable");
  });

  it("RF-NMCP-024: ending the turn releases the family markers with the MCP marker", () => {
    setAllowance("shell", "2");
    const turn = turnBudget.beginMcpTurn({ projectRoot: root, id: "fam-end" });
    expect(turnBudget.consumeMcpTurnCall().ok).toBe(true);
    expect(consumeTurnCall("shell").ok).toBe(true);
    const dir = turnBudget.turnDirFor(root);
    expect(fs.readdirSync(dir).length).toBeGreaterThan(1);

    turnBudget.endMcpTurn(turn);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("RF-NMCP-024: MCP itself is the shipped single slot in the generic path", () => {
    expect(turnFamilyAllowance("mcp")).toBe(turnBudget.MCP_CALLS_PER_TURN);
    const turn = turnBudget.beginMcpTurn({ projectRoot: root, id: "fam-mcp" });
    expect(consumeTurnCall("mcp").ok).toBe(true);
    expect(consumeTurnCall("mcp").ok).toBe(false);
    turnBudget.endMcpTurn(turn);
  });
});
