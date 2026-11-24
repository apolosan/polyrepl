// RF-WASM-02/03/04 + RF-ACTION-TPUT-04 — the SHIPPED core's ACTION_LINE op, exercised directly:
// no trap on hostile labels, and the sync wrapper / formatActionLine agree with the spec corpus.
import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CORE_OP } from "../../src/wasm/abi.js";
import { loadCore, resetCoreForTests } from "../../src/wasm/core.js";
import { formatActionLineViaCoreSync, resetSyncCoreForTests } from "../../src/wasm/sync-ops.js";
import { formatActionLine, type ActionLineInput } from "../../src/repl/action-line.js";

const CASES = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "..", "fixtures", "wasm-core", "action-line-corpus.json"), "utf8"),
).cases as Array<{ id: string; input: ActionLineInput; expected: string }>;
const base: ActionLineInput = { label: "js script", ok: true, inputBytes: 40, outputBytes: 643, durationMs: 1015 };

describe("ACTION_LINE core op — direct", () => {
  beforeEach(() => { resetCoreForTests(); resetSyncCoreForTests(); });

  it("RF-WASM-02: a lone surrogate in the label yields a well-formed text or a structured error, never a trap", async () => {
    const core = (await loadCore())!;
    for (const label of ["a\ud800b", "\udc00", "x\ud83d", "😀 ok"]) {
      const r = core.callJson<{ text?: string; error?: string }>(CORE_OP.ACTION_LINE, { ...base, label });
      expect(typeof r.text === "string" || typeof r.error === "string", label).toBe(true);
    }
  });

  it("RF-WASM-04: formatActionLineViaCoreSync equals the spec on every non-deferred corpus case; deferred ones return null", async () => {
    await loadCore();
    let viaCore = 0;
    for (const c of CASES) {
      const got = formatActionLineViaCoreSync(c.input);
      if (got === null) continue;
      expect(got, c.id).toBe(c.expected);
      viaCore++;
    }
    expect(viaCore).toBeGreaterThan(1000);
  });

  it("RF-ACTION-TPUT-04: warm formatActionLine equals the spec on the whole corpus (routed or fallback)", async () => {
    await loadCore();
    expect(CASES.map((c) => formatActionLine(c.input))).toEqual(CASES.map((c) => c.expected));
  });

  it("RF-WASM-02: a core {error} reply makes the sync wrapper return null, not throw", async () => {
    await loadCore();
    expect(formatActionLineViaCoreSync({ ...base, label: undefined as unknown as string })).toBeNull();
  });
});
