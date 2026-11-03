/**
 * tests/unit/model-text-cap.test.ts
 *
 * F-REPLCORE-06 [S3] + F-REPLCORE-07 [S3] — the model-facing caps must hold on
 * EVERY path, not only on the success path:
 *
 *   RF-04   the 50 KB / 2000-line gate applies to failed turns and to every
 *           infrastructure-failure envelope too (the lua/python throw used to
 *           happen BEFORE `truncateHead`; shell/julia/lisp/js returned the
 *           envelope raw), with the untruncated text recoverable on disk.
 *   RF-ANY-11  an interpolated `e.message` is clamped to 500 chars before it
 *           reaches an envelope, using the SAME bound as the onlyTool classifier.
 *
 * Two layers are pinned here, on purpose:
 *   1. BEHAVIOR of the shared helpers (`clampErrorText`, `describeError`,
 *      `capModelText`) — pure, no interpreter;
 *   2. WIRING of the six backends (source invariant, same technique as the
 *      RF-CONF-01 battery) plus one real end-to-end round per failure TRANSPORT
 *      (lua throws, shell returns) with a >50 KB failed turn.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
} from "@earendil-works/pi-coding-agent";
import {
  MAX_ERROR_TEXT_CHARS,
  capModelText,
  clampErrorText,
  describeError,
} from "../../src/tools/model-text-cap.js";
import { MAX_DISPATCH_ERROR_CHARS } from "../../src/repl/only-tool-dispatch.js";
import { polyreplTool } from "../../src/tools/polyrepl.js";

const ROOT = path.resolve(".");
const TOOLS: Record<string, string> = {
  lua: "src/tools/luarepl.ts",
  python: "src/tools/pyrepl.ts",
  js: "src/tools/jsrepl.ts",
  shell: "src/tools/shellrepl.ts",
  julia: "src/tools/juliaRepl.ts",
  lisp: "src/tools/sbclRepl.ts",
};

let root = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-textcap-"));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("RF-ANY-11: an interpolated runtime message is clamped before it reaches an envelope", () => {
  it("RF-ANY-11: a message under the bound is returned verbatim (no truncation noise)", () => {
    const short = "spawn /usr/bin/bash ENOENT";
    expect(clampErrorText(short)).toBe(short);
    expect(describeError(new Error(short))).toBe(short);
  });

  it("RF-ANY-11: a 5000-char message is cut to the bound and keeps its head", () => {
    const head = "spawn /opt/interpreter";
    const long = head + "x".repeat(5_000);
    const clamped = clampErrorText(long);
    expect(clamped.length).toBe(MAX_ERROR_TEXT_CHARS);
    expect(clamped.startsWith(head)).toBe(true);
    expect(clamped).not.toContain("x".repeat(MAX_ERROR_TEXT_CHARS + 1));
  });

  it("RF-ANY-11: the envelope bound equals the onlyTool classifier bound (one contract, two sites)", () => {
    expect(MAX_ERROR_TEXT_CHARS).toBe(MAX_DISPATCH_ERROR_CHARS);
  });

  it("RF-ANY-11: a thrown non-Error is stringified and clamped, never lost", () => {
    expect(describeError("plain string failure")).toContain("plain string failure");
    expect(describeError(42)).toBe("42");
    expect(describeError(new Error(""))).toBe("unknown error");
    expect(describeError("y".repeat(9_000)).length).toBe(MAX_ERROR_TEXT_CHARS);
  });

  it("RF-ANY-11: a 900-char OS message cannot flood the context through a composed error line", () => {
    const line = `Shell session error: ${describeError(new Error("z".repeat(900)))}`;
    // The prefix is ours; the unbounded part is the message.
    expect(line.length).toBeLessThan(MAX_ERROR_TEXT_CHARS + "Shell session error: ".length + 1);
  });
});

describe("RF-04: the model-facing text gate applies to any envelope", () => {
  it("RF-04: an envelope under both caps is returned untouched and writes no recovery file", () => {
    const envelope = "## [OUTPUT]\nshort body\n\n## [END]";
    const capped = capModelText(envelope, root);
    expect(capped.text).toBe(envelope);
    expect(capped.truncated).toBe(false);
    expect(capped.fullPath).toBeUndefined();
    expect(fs.existsSync(path.join(root, ".agent", "last-full-output.log"))).toBe(false);
  });

  it("RF-04: a >2000-line envelope is truncated, annotated, and fully recoverable on disk", () => {
    const body = Array.from({ length: DEFAULT_MAX_LINES + 500 }, (_, i) => `line-${i}`).join("\n");
    const envelope = `## [OUTPUT]\n${body}\n\n## [END]`;
    const capped = capModelText(envelope, root);

    expect(capped.truncated).toBe(true);
    expect(capped.text).toContain("Output truncated:");
    expect(capped.text.split("\n").length).toBeLessThan(DEFAULT_MAX_LINES + 10);
    expect(capped.fullPath).toBe(path.join(root, ".agent", "last-full-output.log"));
    // The tail the model did NOT receive is recoverable byte-for-byte.
    const onDisk = fs.readFileSync(capped.fullPath!, "utf8");
    expect(onDisk).toBe(envelope);
    expect(onDisk).toContain(`line-${DEFAULT_MAX_LINES + 499}`);
  });

  it("RF-04: a single 200 KB line is caught by the BYTE cap (line count alone would miss it)", () => {
    const envelope = `## [OUTPUT]\n${"x".repeat(200 * 1024)}\n\n## [END]`;
    const capped = capModelText(envelope, root);

    expect(capped.truncated).toBe(true);
    expect(Buffer.byteLength(capped.text, "utf8")).toBeLessThan(DEFAULT_MAX_BYTES + 400);
    expect(fs.statSync(capped.fullPath!).size).toBeGreaterThan(200 * 1024);
  });

  it("RF-04: an unwritable recovery path degrades to a capped text without the path hint", () => {
    // A directory squatting on the recovery file name: the write fails, the cap holds.
    fs.mkdirSync(path.join(root, ".agent", "last-full-output.log"), { recursive: true });
    const envelope = `## [OUTPUT]\n${"y".repeat(120 * 1024)}`;
    const capped = capModelText(envelope, root);

    expect(capped.truncated).toBe(true);
    expect(capped.fullPath).toBeUndefined();
    expect(capped.text).toContain("Output truncated:");
    expect(capped.text).not.toContain("Full output saved to");
    expect(capped.text.length).toBeLessThan(envelope.length);
  });
});

describe("RF-04: every backend routes its model-facing text through the shared gate", () => {
  it("RF-REPLCORE-06: the throwing backends cap the envelope BEFORE they throw", () => {
    for (const file of ["src/tools/luarepl.ts", "src/tools/pyrepl.ts"]) {
      const text = fs.readFileSync(path.join(ROOT, file), "utf8");
      expect(text, `${file} must import the shared gate`).toContain('from "./model-text-cap.js"');
      // A plain `throw new Error(envelope)` is exactly the F-REPLCORE-06 regression.
      expect(text, `${file} throws the raw envelope again`).not.toMatch(/throw new Error\(envelope\)/);
      expect(text, `${file} must throw the capped text`).toMatch(/throw new Error\(capModelText\(envelope, projectRoot\)\.text\)/);
    }
  });

  it("RF-REPLCORE-06: the returning backends cap their infra-failure text", () => {
    for (const file of ["src/tools/shellrepl.ts", "src/tools/juliaRepl.ts", "src/tools/sbclRepl.ts"]) {
      const text = fs.readFileSync(path.join(ROOT, file), "utf8");
      expect(text, `${file} must import the shared gate`).toContain('from "./model-text-cap.js"');
      expect(text, `${file} must cap the infra-failure envelope`).toContain(
        "const capped = capModelText(envelope, projectRoot)",
      );
      expect(text, `${file} must return the capped text`).toContain("text: capped.text");
      // The unbounded interpolation is the F-REPLCORE-07 regression.
      expect(text, `${file} interpolates a raw e.message`).not.toMatch(/session error: \$\{e instanceof Error/);
    }
  });

  it("RF-REPLCORE-06/07: the js boot-failure text is clamped and capped", () => {
    const text = fs.readFileSync(path.join(ROOT, "src/tools/jsrepl.ts"), "utf8");
    expect(text).toContain('from "./model-text-cap.js"');
    expect(text).toMatch(/JSREPL: turn failed: \$\{describeError\(e\)\}/);
    expect(text).toContain("capModelText(");
    // And its FAILED TURN no longer returns before the gate: the 50KB/2000-line
    // truncation must run first, exactly as on the success path.
    const truncateAt = text.indexOf("truncateHead(envelope");
    const failureReturnAt = text.indexOf("if (!result.ok) {");
    expect(truncateAt).toBeGreaterThan(-1);
    expect(failureReturnAt).toBeGreaterThan(truncateAt);
  });

  for (const [lang, file] of Object.entries(TOOLS)) {
    it(`RF-ANY-18b (${lang}): the failed tool turn keeps the error channel empty`, () => {
      const text = fs.readFileSync(path.join(ROOT, file), "utf8");
      if (lang === "lua" || lang === "python" || lang === "js") {
        expect(text).toContain("toolTurnResult(payload.tool, { singleRender: true })");
      } else if (lang === "julia" || lang === "lisp") {
        expect(text).toContain('error: payload.tool.isError ? "" : undefined');
      } else {
        // Shell is the reference implementation: the error channel stays empty.
        expect(text).toContain('payload.kind === "tool" ? "" : (turnError ?? "unknown")');
      }
    });
  }
});

describe("RF-04: a >50 KB FAILED turn is capped end-to-end (both failure transports)", () => {
  /** A nested tool that fails with a 60 KB body: the failed-turn equivalent of a big dump. */
  const HUGE = 60_000;

  function ctxFor(cwd: string, executed: { count: number }) {
    return {
      cwd,
      tools: [{ name: "fake_tool" }],
      executeTool: async () => {
        executed.count += 1;
        return {
          result: { content: [{ type: "text" as const, text: "E".repeat(HUGE) }], details: {} },
          isError: true,
        };
      },
    };
  }

  function stateFile(cwd: string, language: string): void {
    fs.mkdirSync(path.join(cwd, ".agent"), { recursive: true });
    fs.writeFileSync(
      path.join(cwd, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_only_tool__: true, __polyrepl_last_used_language__: language }),
    );
  }

  it("RF-REPLCORE-06: the THROWING path (lua) ships a truncated envelope and the full text on disk", async () => {
    stateFile(root, "lua");
    const executed = { count: 0 };
    const execute = polyreplTool.execute as unknown as (
      id: string,
      params: unknown,
      signal: undefined,
      onUpdate: undefined,
      ctx: unknown,
    ) => Promise<unknown>;

    let thrown = "";
    try {
      await execute("cap-lua", { code: "@tool fake_tool {}" }, undefined, undefined, ctxFor(root, executed));
    } catch (error) {
      thrown = error instanceof Error ? error.message : String(error);
    }

    expect(executed.count).toBe(1);
    expect(thrown, "lua is expected to throw the envelope on a failed turn").not.toBe("");
    expect(thrown).toContain("Output truncated:");
    expect(thrown.length).toBeLessThan(HUGE);
    const full = path.join(root, ".agent", "last-full-output.log");
    expect(fs.existsSync(full)).toBe(true);
    expect(fs.statSync(full).size).toBeGreaterThan(HUGE);
  }, 120_000);

  it("RF-REPLCORE-06: the RETURNING path (shell) ships a truncated envelope, not a raw one", async () => {
    stateFile(root, "shell");
    const executed = { count: 0 };
    const execute = polyreplTool.execute as unknown as (
      id: string,
      params: unknown,
      signal: undefined,
      onUpdate: undefined,
      ctx: unknown,
    ) => Promise<{ content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> }>;

    const result = await execute("cap-shell", { code: "@tool fake_tool {}" }, undefined, undefined, ctxFor(root, executed));
    const text = result.content.map((c) => c.text).join("\n");

    expect(executed.count).toBe(1);
    expect(text).toContain("Output truncated:");
    expect(text.length).toBeLessThan(HUGE);
  }, 120_000);
});
