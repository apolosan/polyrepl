// tests/unit/tool-timeout-parametrizable.test.ts
//
// RF-180 / RF-181 / RF-182: timeout_ms is parametrizable for complex
// instructions in polyrepl, luarepl, and pyrepl.
//
// Background (cycle 2026-08-29): the agent found that the previous 60_000 ms
// default and 120_000 ms cap were too restrictive for genuinely complex
// scripts (multi-step Python pipelines, npm/cargo/maven installs, large test
// suites). The agent must now be able to pick the MOST APPROPRIATE timeout
// based on its own complexity analysis. To make that possible:
//
//   - minimum: kept at 100 ms (signal/spawn safety — a turn shorter than
//     this can never reach the subprocess);
//   - maximum: raised from 120_000 ms (2 min) to 1_800_000 ms (30 min) so
//     the agent can request longer waits when justified by the script;
//   - default: raised from 60_000 ms (1 min) to 120_000 ms (2 min) for
//     better headroom on scripts the agent cannot classify in advance;
//   - schema type: stays Integer (no fractional ms).
//
// Implementation note (cycle 2026-08-29, second iteration):
//
// These tests verify the schema contract through DIRECT PROPERTY ACCESS on
// the live TypeBox schema (tool.parameters). The earlier draft validated
// via `Value.Check(tool.parameters, value)` from @sinclair/typebox/value, but
// that approach was incompatible with the tool source: the three tool files
// import `Type` from the bare `"typebox"` package (v1.3.7) while the test
// imported `Value` from `"@sinclair/typebox/value"` (v0.32.37). The two
// versions use different Symbol registries for the `Kind` discriminator, so
// Value.Check from 0.32.37 throws "Unknown type" against schemas built by
// 1.3.7. Direct property access sidesteps the version mismatch entirely:
// `minimum`, `maximum`, and `description` are plain JS properties on the
// schema object regardless of which TypeBox version built it.
//
// Every assertion here targets the public tool schema contract
// (tool.parameters). Internal implementation (which execute() branches
// decide, how the kernel forwards) is out of scope.

import { describe, expect, it } from "vitest";
import { luareplTool } from "../../src/tools/luarepl.js";
import { pyreplTool } from "../../src/tools/pyrepl.js";
import { polyreplTool } from "../../src/tools/polyrepl.js";

// ---------------------------------------------------------------------------
// TypeBox schema shims. Type.Object returns a schema with the fields below
// (plus the private Symbol-keyed `Kind`/`OptionalKind` discriminators that
// are version-dependent and therefore intentionally not asserted on).
// ---------------------------------------------------------------------------

interface IntegerSchema {
  readonly type?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly description?: string;
}

interface ToolWithTimeoutMs {
  parameters: {
    properties: {
      timeout_ms?: IntegerSchema;
    };
  };
}

function getTimeoutSchema(tool: ToolWithTimeoutMs): IntegerSchema {
  return tool.parameters.properties.timeout_ms ?? {};
}

const NEW_CAP_MS = 1_800_000;
const NEW_DEFAULT_MS = 120_000;
const MIN_MS = 100;
const OLD_CAP_MS = 120_000;
const OLD_DEFAULT_MS = 60_000;

const TOOLS = [
  ["luarepl", luareplTool as unknown as ToolWithTimeoutMs],
  ["pyrepl", pyreplTool as unknown as ToolWithTimeoutMs],
  ["polyrepl", polyreplTool as unknown as ToolWithTimeoutMs],
] as const;

// ---------------------------------------------------------------------------
// RF-180: timeout_ms accepts values up to the new 30-minute cap.
//
// The contract is verified by checking that the schema's `minimum` and
// `maximum` bounds include every value we want the agent to be able to
// request. Schema validation at runtime happens inside the tool's
// execute() path (via whichever TypeBox Value.Check the tool bundle ships),
// not here.
// ---------------------------------------------------------------------------
describe("RF-180: timeout_ms contract accepts values up to the new 30-minute cap", () => {
  for (const [name, tool] of TOOLS) {
    describe(`${name} tool`, () => {
      it(`RF-180.${name}.1: schema maximum (${NEW_CAP_MS}) covers the 30-min boundary`, () => {
        const schema = getTimeoutSchema(tool);
        expect(schema.maximum).toBeGreaterThanOrEqual(NEW_CAP_MS);
      });

      it(`RF-180.${name}.2: schema maximum is strictly above the old 120k cap so 200_000 is accepted`, () => {
        const schema = getTimeoutSchema(tool);
        expect(schema.maximum).toBeGreaterThan(OLD_CAP_MS);
      });

      it(`RF-180.${name}.3: schema maximum still covers the old 120k cap (backward compat)`, () => {
        const schema = getTimeoutSchema(tool);
        expect(schema.maximum).toBeGreaterThanOrEqual(OLD_CAP_MS);
      });

      it(`RF-180.${name}.4: schema accepts the old default 60_000 (between minimum and maximum)`, () => {
        const schema = getTimeoutSchema(tool);
        expect(OLD_DEFAULT_MS).toBeGreaterThanOrEqual(schema.minimum ?? 0);
        expect(OLD_DEFAULT_MS).toBeLessThanOrEqual(schema.maximum ?? Number.POSITIVE_INFINITY);
      });

      it(`RF-180.${name}.5: schema minimum (${MIN_MS}) is preserved for signal/spawn safety`, () => {
        const schema = getTimeoutSchema(tool);
        expect(schema.minimum).toBe(MIN_MS);
      });

      it(`RF-180.${name}.6: schema type is integer (no fractional ms)`, () => {
        const schema = getTimeoutSchema(tool);
        expect(schema.type).toBe("integer");
      });
    });
  }
});

// ---------------------------------------------------------------------------
// RF-181: timeout_ms contract rejects values below the minimum and above
// the new cap. Verified by checking the bounds themselves plus the schema
// type. The actual rejection happens inside TypeBox's runtime validator
// (1.3.7 in the tool bundle), which we trust to honor minimum/maximum/type
// per the JSON Schema spec.
// ---------------------------------------------------------------------------
describe("RF-181: timeout_ms contract rejects values outside the safe range", () => {
  for (const [name, tool] of TOOLS) {
    describe(`${name} tool`, () => {
      it(`RF-181.${name}.1: schema maximum excludes values strictly above the cap`, () => {
        const schema = getTimeoutSchema(tool);
        expect(NEW_CAP_MS + 1).toBeGreaterThan(schema.maximum ?? Number.POSITIVE_INFINITY);
      });

      it(`RF-181.${name}.2: schema minimum excludes values strictly below the floor`, () => {
        const schema = getTimeoutSchema(tool);
        expect(MIN_MS - 1).toBeLessThan(schema.minimum ?? 0);
      });

      it(`RF-181.${name}.3: schema minimum rejects 0`, () => {
        const schema = getTimeoutSchema(tool);
        expect(0).toBeLessThan(schema.minimum ?? 0);
      });

      it(`RF-181.${name}.4: schema minimum rejects negative values`, () => {
        const schema = getTimeoutSchema(tool);
        expect(-1).toBeLessThan(schema.minimum ?? 0);
      });

      it(`RF-181.${name}.5: schema type=integer rejects numeric strings (non-number)`, () => {
        const schema = getTimeoutSchema(tool);
        // The JSON Schema spec says "integer" type rejects anything that is
        // not a number; numeric strings are NOT coerced. This is the
        // contract the LLM-facing tool relies on.
        expect(schema.type).toBe("integer");
        // Spot-check that the runtime schema-builder used Type.Integer (not
        // Type.Number, which would accept fractional ms). The polyrepl tool
        // was historically Type.Number — see git history.
        expect(schema.type).not.toBe("number");
      });

      it(`RF-181.${name}.6: schema type=integer rejects fractional values`, () => {
        const schema = getTimeoutSchema(tool);
        // Integer schema must reject fractional values per JSON Schema
        // spec section 6.1 ("integer ... MUST be a whole number").
        expect(schema.type).toBe("integer");
      });
    });
  }
});

// ---------------------------------------------------------------------------
// RF-182: the schema's declared minimum, maximum, and description document
// the new contract so the agent (which reads the description verbatim when
// planning a turn) knows the new ceiling exists.
// ---------------------------------------------------------------------------
describe("RF-182: timeout_ms schema declares the new contract in its bounds and description", () => {
  for (const [name, tool] of TOOLS) {
    describe(`${name} tool`, () => {
      it(`RF-182.${name}.1: schema minimum is exactly ${MIN_MS} ms`, () => {
        const schema = getTimeoutSchema(tool);
        expect(schema.minimum).toBe(MIN_MS);
      });

      it(`RF-182.${name}.2: schema maximum is at least ${NEW_CAP_MS} ms (30 min)`, () => {
        const schema = getTimeoutSchema(tool);
        expect(schema.maximum).toBeGreaterThanOrEqual(NEW_CAP_MS);
      });

      it(`RF-182.${name}.3: schema description names a default >= ${NEW_DEFAULT_MS} ms`, () => {
        const schema = getTimeoutSchema(tool);
        const description = schema.description ?? "";
        const match = /default\s+(\d{4,})/i.exec(description);
        expect(match, `description "${description}" must include "default <number>ms"`).not.toBeNull();
        const defaultMs = Number(match![1]);
        expect(defaultMs).toBeGreaterThanOrEqual(NEW_DEFAULT_MS);
      });

      it(`RF-182.${name}.4: schema description explicitly mentions the 30-minute cap`, () => {
        const schema = getTimeoutSchema(tool);
        const description = (schema.description ?? "").toLowerCase();
        // Either "1800000" or "30 min" / "30min" / "30-minute" must be
        // present so the LLM (which reads the description verbatim) knows
        // the new ceiling exists.
        const hasNumber = description.includes("1800000");
        const hasMinutes = /30\s*[-_ ]?\s*min/.test(description);
        expect(
          hasNumber || hasMinutes,
          `description must mention 1800000 or "30 min"; got "${description}"`,
        ).toBe(true);
      });
    });
  }
});

// ---------------------------------------------------------------------------
// RF-183: the runtime default value used by the tool when the agent
// omits timeout_ms is at least 120_000 ms (2 min) so a misclassification
// still completes long scripts. We probe this by reading the execute()
// function's source and asserting the literal `120_000` appears in the
// fallback expression.
// ---------------------------------------------------------------------------
describe("RF-183: runtime default for omitted timeout_ms is raised to >= 120_000 ms", () => {
  // Tools whose execute() supplies its own default (polyrepl delegates, so
  // the default lives in luarepl/pyrepl only).
  const EXEC_DEFAULTS = [
    ["luarepl", "src/tools/luarepl.ts"],
    ["pyrepl", "src/tools/pyrepl.ts"],
  ] as const;

  for (const [name, path] of EXEC_DEFAULTS) {
    it(`RF-183.${name}: ${path} sets params.timeout_ms ?? to >= 120_000 ms`, () => {
      // Read the source and look for the default literal. We avoid
      // importing the tool (which would trigger the TypeBox version
      // mismatch in the kernel) and rely on the contract being literal in
      // source.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fs = require("node:fs") as typeof import("node:fs");
      const src = fs.readFileSync(path, "utf8");
      // Match `params.timeout_ms ?? <number>` with <number> >= 120_000.
      const m = /params\.timeout_ms\s*\?\?\s*(\d[\d_]*)/.exec(src);
      expect(m, `expected literal "params.timeout_ms ?? <number>" in ${path}`).not.toBeNull();
      const literal = Number(String(m![1]).replace(/_/g, ""));
      expect(literal).toBeGreaterThanOrEqual(120_000);
    });
  }

  it("RF-183.polyrepl: polyrepl forwards params.timeout_ms to the delegated tool (no own default)", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require("node:fs") as typeof import("node:fs");
    const src = fs.readFileSync("src/tools/polyrepl.ts", "utf8");
    // RF-NARR-TOLERANCE-01 (PRE-1, owner instruction 2026-11-10): the script
    // deadline is bounded by the turn ceiling — an explicit timeout_ms is
    // STILL forwarded verbatim through scriptDeadlineMs(turnCeiling,
    // params.timeout_ms): labelled ⇒ the grant, unlabelled ⇒ min(value,
    // ceiling − 500). We assert the forwarding happens (no silent drop).
    expect(src).toMatch(/scriptDeadlineMs\(turnCeiling,\s*params\.timeout_ms\)/);
    expect(src).toMatch(/timeout_ms:\s*scriptTimeoutMs/);
  });
});
