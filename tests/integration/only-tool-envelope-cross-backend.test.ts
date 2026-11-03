/**
 * tests/integration/only-tool-envelope-cross-backend.test.ts
 *
 * RF-ANY-18b + RF-CONF-07 — F-REPLCORE-01 [S2] and F-REPLCORE-04 [S2].
 *
 * F-REPLCORE-04 located the hole: `tests/unit/only-tool-envelope-errors.test.ts`
 * hardcodes `__polyrepl_last_used_language__: "shell"`, so the entire onlyTool
 * failure battery pins ONE backend. A failure rendered twice by lua/python/js/
 * julia/lisp passed every gate (F-REPLCORE-01: `toolTurnResult` put the failure
 * text in BOTH channels, and `buildToolText` appended it again behind
 * `[DUMP][ERROR]`).
 *
 * This battery parameterizes the SAME dispatch failure over the SIX language
 * hints and asserts on the ENVELOPE SECTIONS, not just on the assembled text:
 *   - the failure reason occupies the [OUTPUT] body EXACTLY ONCE;
 *   - the [OUTPUT] body carries no [DUMP][ERROR] / [DUMP][ERRO] duplicate;
 *   - [INPUT] carries the rejected call, so the turn is auditable;
 *   - the target tool is NEVER executed (fail-closed dispatch);
 *   - the envelope keeps its section set even on a failed turn.
 *
 * Shape note (deliberate, see report): the failure SURFACE is still per backend —
 * lua/python THROW the envelope while js/shell/julia/lisp RETURN it
 * (F-REPLCORE-02, held for the JEV ruling on the public failure contract). The
 * runner therefore accepts both transports and asserts on the envelope content,
 * which is the property this battery pins.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { polyreplTool } from "../../src/tools/polyrepl.js";
import { classifyOnlyToolDispatch } from "../../src/repl/only-tool-dispatch.js";

/** The six language hints the consolidated tool routes on. */
const LANGUAGES = ["lua", "python", "js", "julia", "lisp", "shell"] as const;
type Language = (typeof LANGUAGES)[number];

/** Canonical + pt-br section labels: the assertion must not depend on the live locale. */
const LABELS: Record<string, RegExp> = {
  ENV: /^(ENV|AMBIENTE)$/,
  STATE: /^(STATE|ESTADO)$/,
  INPUT: /^(INPUT|ENTRADA)$/,
  OUTPUT: /^(OUTPUT|SAÍDA)$/,
  END: /^(END|FIM)$/,
};

interface ParsedSection {
  label: string;
  body: string;
}

/** Split an envelope into `## [LABEL]` sections (bodies keep their raw lines). */
function parseSections(envelope: string): ParsedSection[] {
  const sections: ParsedSection[] = [];
  let current: ParsedSection | undefined;
  for (const line of envelope.split("\n")) {
    const header = line.match(/^##\s*\[([^\]]+)\]/);
    if (header) {
      current = { label: header[1]!, body: "" };
      sections.push(current);
      continue;
    }
    if (current) current.body = current.body === "" ? line : `${current.body}\n${line}`;
  }
  return sections;
}

/** Body of the section whose rendered label matches `label` (canonical or localized). */
function sectionBody(envelope: string, label: keyof typeof LABELS): string | undefined {
  const match = parseSections(envelope).find((section) => LABELS[label]!.test(section.label));
  if (!match) return undefined;
  // Drop the fence lines and blank padding: they are rendering, not content.
  return match.body
    .split("\n")
    .filter((line) => !line.startsWith("```") && line.trim() !== "")
    .join("\n");
}

function occurrences(haystack: string, needle: string): number {
  if (needle === "") return 0;
  return haystack.split(needle).length - 1;
}

interface FakeOutcome {
  result: { content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> };
  isError: boolean;
}

interface ToolOutcome {
  content: Array<{ type: "text"; text: string }>;
  details: Record<string, unknown>;
}

type PolyreplExecute = (
  id: string,
  params: unknown,
  signal: undefined,
  onUpdate: undefined,
  ctx: unknown,
) => Promise<ToolOutcome>;

interface RunResult {
  /** Envelope handed to the model — from details.envelope or the thrown message. */
  envelope: string;
  /** Whether the backend threw instead of returning (F-REPLCORE-02 shape). */
  threw: boolean;
  executed: number;
}

const DISPATCH_TARGET = "nope_tool";

/** The exact message the classifier produces for this fixture (source of truth). */
function expectedFailureText(): string {
  const failure = classifyOnlyToolDispatch({
    tool: DISPATCH_TARGET,
    callable: ["fake_tool"],
    executeToolAvailable: true,
  });
  if (failure === undefined) throw new Error("fixture error: the classifier must fail this dispatch closed");
  return failure;
}

describe.each(LANGUAGES)("RF-ANY-18b: onlyTool failure envelope on the %s backend", (language: Language) => {
  let root: string;
  let executed: number;

  const ctxFor = () => ({
    cwd: root,
    tools: [{ name: "fake_tool" }],
    executeTool: async (): Promise<FakeOutcome> => {
      executed += 1;
      return { result: { content: [{ type: "text", text: "MUST-NOT-RUN" }], details: {} }, isError: false };
    },
  });

  async function run(code: string): Promise<RunResult> {
    const ctx = ctxFor();
    try {
      const execute = polyreplTool.execute as unknown as PolyreplExecute;
      const result = await execute("call-cross-backend", { code }, undefined, undefined, ctx);
      const details = result.details as { envelope?: string };
      return {
        envelope: details.envelope ?? result.content.map((c) => c.text).join("\n"),
        threw: false,
        executed,
      };
    } catch (error) {
      return {
        envelope: error instanceof Error ? error.message : String(error),
        threw: true,
        executed,
      };
    }
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), `polyrepl-onlytool-x-${language}-`));
    fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
    fs.writeFileSync(
      path.join(root, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_only_tool__: true, __polyrepl_last_used_language__: language }),
    );
    executed = 0;
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it(`${language}: the dispatch failure occupies [OUTPUT] exactly once (no [DUMP][ERROR] duplicate)`, async () => {
    const failureText = expectedFailureText();
    const { envelope, executed: runs } = await run(`@tool ${DISPATCH_TARGET} {}`);

    const output = sectionBody(envelope, "OUTPUT");
    expect(output, "the envelope must carry an [OUTPUT] section").toBeDefined();

    // The whole point of F-REPLCORE-01: ONE render of the failure reason.
    expect(occurrences(output!, failureText)).toBe(1);
    // ... and no duplicate smuggled behind the dump-error trailer.
    expect(output).not.toMatch(/\[DUMP\]\[(ERROR|ERRO)\]/);
    // The doubled rendering made the [OUTPUT] body ~2x the message; keep a bound
    // that a duplicate cannot satisfy.
    expect(output!.length).toBeLessThan(failureText.length * 2);
    // The reason must still reach the model, not be silently dropped.
    expect(envelope).toContain(failureText);
    // Fail-closed dispatch: no target tool ran.
    expect(runs).toBe(0);
  }, 120_000);

  it(`${language}: the rejected call is auditable in [INPUT] and the envelope keeps its sections`, async () => {
    const { envelope } = await run(`@tool ${DISPATCH_TARGET} {}`);

    const input = sectionBody(envelope, "INPUT");
    expect(input, "the envelope must carry an [INPUT] section").toBeDefined();
    expect(input).toContain(`${DISPATCH_TARGET}()`);

    // A failed turn is still a POLYREPL turn: every canonical section survives.
    for (const label of ["ENV", "STATE", "OUTPUT", "END"] as const) {
      expect(sectionBody(envelope, label), `missing [${label}] on a failed turn`).toBeDefined();
    }
    // The failure must never masquerade as a successful turn.
    expect(envelope).not.toContain("MUST-NOT-RUN");
  }, 120_000);
});
