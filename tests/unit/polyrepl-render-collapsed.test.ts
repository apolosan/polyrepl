// RF-171: polyreplTool.renderResult must use the language threaded through
// result.details.polyreplLanguage — set by execute() from the same hint
// variable that drove the routing decision. There is NO detection anywhere:
// the routing language and the preview header both observe the persisted
// state written by `/polyrepl <lang> on|off`. The wire-up is verified by
// spying on buildCollapsedPreview through vi.mock.
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Capture calls to buildCollapsedPreview; render the chosen header so the
// Markdown component receives a syntactically valid string.
const buildCollapsedPreviewSpy = vi.fn(
  (envelope: string, language: "lua" | "python" | "js" | "julia" | "lisp"): string => {
    const header =
      language === "python"
        ? "## [PYREPL]"
        : language === "js"
        ? "## [JSREPL]"
        : language === "julia"
        ? "## [JULIAREPL]"
        : language === "lisp"
        ? "## [LISPREPL]"
        : "## [LUAREPL]";
    return [header, envelope, "_ctrl+o to expand_"].join("\n");
  },
);

vi.mock("../../src/repl/envelope.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../src/repl/envelope.js")
  >("../../src/repl/envelope.js");
  return {
    ...actual,
    buildCollapsedPreview: buildCollapsedPreviewSpy,
  };
});

const { polyreplTool, rememberLanguage } = await import("../../src/tools/polyrepl.js");
let isolatedRoot = "";

const LUA_FULL = [
  "## [ENV]", "```text",
  "lua=Lua 5.5 rep=lua5.5 -i polyrepl=0.6.0",
  "```", "",
  "## [STATE]", "```text",
  "AGENT_STATE keys: x (1 entries, AGENT_VERSION=1)",
  "```", "",
  "## [INPUT]", "```text", "print('hi')", "```", "",
  "## [OUTPUT]", "```text", "hi", "```", "",
  "## [END]",
].join("\n");

const PY_FULL = [
  "## [ENV]", "```text",
  "lang=python py=3.12.1 ipykernel=6.0.0 jc=4.0.0 zmq=1.0.0 rep=python3 -i polyrepl=0.6.0",
  "```", "",
  "## [STATE]", "```text",
  "AGENT_STATE keys: x (1 entries, AGENT_VERSION=1)",
  "```", "",
  "## [INPUT]", "```text", "print('hi')", "```", "",
  "## [OUTPUT]", "```text", "hi", "```", "",
  "## [END]",
].join("\n");

function fakeTheme(): never {
  // polyrepl.ts:renderResult calls getMarkdownTheme() to build the Markdown
  // component. We never inspect that component — we only assert on the spy.
  return {} as never;
}

function makeResult(envelope: string, language?: "lua" | "python" | "js" | "julia" | "lisp") {
  return {
    content: [{ type: "text" as const, text: envelope }],
    details: language === undefined ? { envelope } : { envelope, polyreplLanguage: language },
  };
}

describe("RF-171: polyreplTool.renderResult observes result.details.polyreplLanguage", () => {
  beforeEach(() => {
    buildCollapsedPreviewSpy.mockClear();
    isolatedRoot = mkdtempSync(join(tmpdir(), "polyrepl-render-collapsed-"));
    vi.spyOn(process, "cwd").mockReturnValue(isolatedRoot);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(isolatedRoot, { recursive: true, force: true });
    isolatedRoot = "";
  });

  it("RF-171.1: details.polyreplLanguage='lua' → buildCollapsedPreview(envelope, 'lua') — the bug fix", () => {
    try {
      polyreplTool.renderResult(
        makeResult(LUA_FULL, "lua"),
        { expanded: false, isPartial: false },
        fakeTheme(),
      );
    } catch {
      /* ignore — Markdown theme shape is irrelevant */
    }
    expect(buildCollapsedPreviewSpy).toHaveBeenCalledTimes(1);
    expect(buildCollapsedPreviewSpy).toHaveBeenCalledWith(
      expect.stringContaining("lua=Lua 5.5"),
      "lua",
    );
  });

  it("RF-171.2: details.polyreplLanguage='python' → buildCollapsedPreview(envelope, 'python') — regression for python path", () => {
    try {
      polyreplTool.renderResult(
        makeResult(PY_FULL, "python"),
        { expanded: false, isPartial: false },
        fakeTheme(),
      );
    } catch {
      /* ignore */
    }
    expect(buildCollapsedPreviewSpy).toHaveBeenCalledTimes(1);
    expect(buildCollapsedPreviewSpy).toHaveBeenCalledWith(
      expect.stringContaining("lang=python"),
      "python",
    );
  });

  it("RF-171.3: missing polyreplLanguage → falls back to the persisted hint via recallLanguage (no envelope detection)", () => {
    rememberLanguage("lua", isolatedRoot);
    try {
      polyreplTool.renderResult(
        makeResult(LUA_FULL),
        { expanded: false, isPartial: false },
        fakeTheme(),
      );
    } catch {
      /* ignore */
    }
    expect(buildCollapsedPreviewSpy).toHaveBeenCalledTimes(1);
    // RF-335 fix (LLM-feedback): when details.polyreplLanguage is absent
    // (e.g., synthetic error result), renderResult consults recallLanguage(cwd) —
    // the SAME persisted hint that drove execute()'s routing — so the header
    // reflects the active backend even without the threaded field. The project
    // .agent/polyrepl-state.json here stores hint="lua", so the fallback
    // resolves to "lua" rather than the DEFAULT_REPL="python" that previously
    // produced the spurious [PYREPL] under LUAREPL mode. renderResult must
    // NOT inspect the envelope to pick a language.
    expect(buildCollapsedPreviewSpy).toHaveBeenCalledWith(
      expect.any(String),
      "lua",
    );
  });

  it("RF-171.6: details.polyreplLanguage='js' → buildCollapsedPreview(envelope, 'js') — honors the third language", () => {
    try {
      polyreplTool.renderResult(
        makeResult(LUA_FULL, "js"),
        { expanded: false, isPartial: false },
        fakeTheme(),
      );
    } catch {
      /* ignore */
    }
    expect(buildCollapsedPreviewSpy).toHaveBeenCalledTimes(1);
    expect(buildCollapsedPreviewSpy).toHaveBeenCalledWith(
      expect.stringContaining("lua=Lua 5.5"),
      "js",
    );
  });

  it("RF-171.7: details.polyreplLanguage='julia' → buildCollapsedPreview(envelope, 'julia') — honors the fourth backend", () => {
    try {
      polyreplTool.renderResult(
        makeResult(LUA_FULL, "julia"),
        { expanded: false, isPartial: false },
        fakeTheme(),
      );
    } catch {
      /* ignore */
    }
    expect(buildCollapsedPreviewSpy).toHaveBeenCalledTimes(1);
    expect(buildCollapsedPreviewSpy).toHaveBeenCalledWith(
      expect.any(String),
      "julia",
    );
  });

  it("RF-171.8: details.polyreplLanguage='lisp' → buildCollapsedPreview(envelope, 'lisp') — honors the fifth backend", () => {
    try {
      polyreplTool.renderResult(
        makeResult(LUA_FULL, "lisp"),
        { expanded: false, isPartial: false },
        fakeTheme(),
      );
    } catch {
      /* ignore */
    }
    expect(buildCollapsedPreviewSpy).toHaveBeenCalledTimes(1);
    expect(buildCollapsedPreviewSpy).toHaveBeenCalledWith(
      expect.any(String),
      "lisp",
    );
  });

  it("RF-171.4: expanded=true bypasses buildCollapsedPreview (regression for bypass path)", () => {
    try {
      polyreplTool.renderResult(
        makeResult(LUA_FULL, "lua"),
        { expanded: true, isPartial: false },
        fakeTheme(),
      );
    } catch {
      /* ignore */
    }
    expect(buildCollapsedPreviewSpy).not.toHaveBeenCalled();
  });

  it("RF-171.5: renderResult does NOT inspect the envelope to detect the language (regression for the no-detection contract)", () => {
    // Pass a Python envelope but claim the language is "lua" via details.
    // renderResult must trust details, NOT the envelope body.
    try {
      polyreplTool.renderResult(
        makeResult(PY_FULL, "lua"),
        { expanded: false, isPartial: false },
        fakeTheme(),
      );
    } catch {
      /* ignore */
    }
    expect(buildCollapsedPreviewSpy).toHaveBeenCalledTimes(1);
    expect(buildCollapsedPreviewSpy).toHaveBeenCalledWith(
      expect.any(String),
      "lua",
    );
  });
});
