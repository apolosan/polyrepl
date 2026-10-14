// tests/scenario/julia-sbcl-stateful.test.ts
// RF-JR-44..48 / RF-LP-44..48: stateful execution test.
// Verifies that AGENT_STATE persists between calls (a variable set in call 1
// is visible in call 2). Skipped automatically when julia/sbcl is not on PATH.
import { beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");

function hasBinary(name: string): boolean {
  const r = spawnSync(name, ["--version"], { stdio: "ignore" });
  return r.status === 0 || r.status === 1;
}

describe("Julia REPL stateful execution (RF-JR-44..48)", () => {
  let juliaAvailable = false;
  beforeAll(() => { juliaAvailable = hasBinary("julia"); });

  it.skipIf(!juliaAvailable)("RF-JR-44: x = 5 persists across calls", async () => {
    const { getJuliaSession } = await import("../../src/repl/julia-session.js");
    const session = getJuliaSession("test");
    const r1 = await session.execute("x = 5");
    expect(r1.ok).toBe(true);
    const r2 = await session.execute("x");
    expect(r2.ok).toBe(true);
    expect(r2.value).toMatch(/5/);
  }, 60_000);

  it.skipIf(!juliaAvailable)("RF-JR-45: AGENT_STATE survives in Julia REPL", async () => {
    const { getJuliaSession } = await import("../../src/repl/julia-session.js");
    const session = getJuliaSession("test-agent");
    const r1 = await session.execute("AGENT_STATE[\"hello\"] = \"world\"");
    expect(r1.ok).toBe(true);
    const r2 = await session.execute("AGENT_STATE[\"hello\"]");
    expect(r2.ok).toBe(true);
    expect(r2.value).toMatch(/world/);
  }, 60_000);

  it.skipIf(!juliaAvailable)("RF-JR-46: helper read_file available after preamble load", async () => {
    const { getJuliaSession } = await import("../../src/repl/julia-session.js");
    const session = getJuliaSession("test-helpers");
    const r = await session.execute("PolyreplHelpers.read_file(\"nonexistent.txt\")");
    expect(r.ok).toBe(true);
  }, 60_000);
});

describe("SBCL REPL stateful execution (RF-LP-44..48)", () => {
  let sbclAvailable = false;
  beforeAll(() => { sbclAvailable = hasBinary("sbcl"); });

  it.skipIf(!sbclAvailable)("RF-LP-44: x = 5 persists across calls", async () => {
    const { getSbclSession } = await import("../../src/repl/sbcl-session.js");
    const session = getSbclSession("test");
    const r1 = await session.execute("(setf x 5)");
    expect(r1.ok).toBe(true);
    const r2 = await session.execute("x");
    expect(r2.ok).toBe(true);
    expect(r2.value).toMatch(/5/);
  }, 60_000);

  it.skipIf(!sbclAvailable)("RF-LP-45: *agent-state* survives in SBCL REPL", async () => {
    const { getSbclSession } = await import("../../src/repl/sbcl-session.js");
    const session = getSbclSession("test-agent");
    const r1 = await session.execute("(setf (gethash :hello *agent-state*) \"world\")");
    expect(r1.ok).toBe(true);
    const r2 = await session.execute("(gethash :hello *agent-state*)");
    expect(r2.ok).toBe(true);
    expect(r2.value).toMatch(/world/);
  }, 60_000);
});
