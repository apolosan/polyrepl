// RF-796 (completes RF-771): the persisted language hint MUST survive a restart.
// Defect guarded here: recallLanguage() only accepted "lua"/"python", so a
// "/polyrepl js on" hint was silently dropped on the next process (cold cache)
// and the caller rewrote the state file back to "python".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  polyreplTool,
  recallLanguage,
  rememberLanguage,
  resetLiveLanguageForTests,
} from "../../src/tools/polyrepl.js";
import { jsreplTool } from "../../src/tools/jsrepl.js";
import { luareplTool } from "../../src/tools/luarepl.js";
import { pyreplTool } from "../../src/tools/pyrepl.js";
import { useReplScriptMode } from "../helpers/repl-script-mode.js";

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-js-hint-"));
  // TOOL-CALL MODE IS THE DEFAULT: this test exercises the REPL script path.
  useReplScriptMode(tmpDir);
  resetLiveLanguageForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
  resetLiveLanguageForTests();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("RF-796: persisted js hint survives a cold cache (RF-771 completion)", () => {
  it("RF-796: rememberLanguage('js') is recalled after the in-memory cache is cleared", () => {
    rememberLanguage("js", tmpDir);
    resetLiveLanguageForTests(); // simulate a process restart: only the file survives
    expect(recallLanguage(tmpDir)).toBe("js");
  });

  it("RF-796: the recalled js hint is not rewritten back to python on first use", () => {
    rememberLanguage("js", tmpDir);
    resetLiveLanguageForTests();
    expect(recallLanguage(tmpDir)).toBe("js");
    const state = JSON.parse(
      fs.readFileSync(path.join(tmpDir, ".agent", "polyrepl-state.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(state.__polyrepl_last_used_language__).toBe("js");
  });

  it("RF-796: lua/python hints keep recalling exactly as before (regression)", () => {
    rememberLanguage("lua", tmpDir);
    resetLiveLanguageForTests();
    expect(recallLanguage(tmpDir)).toBe("lua");
    rememberLanguage("python", tmpDir);
    resetLiveLanguageForTests();
    expect(recallLanguage(tmpDir)).toBe("python");
  });

  it("RF-796/RF-771: polyreplTool.execute delegates to jsreplTool when the hint is js", async () => {
    const jsExec = vi
      .spyOn(jsreplTool, "execute")
      .mockResolvedValue({ content: [{ type: "text", text: "JS_DELEGATE" }], details: {} } as never);
    const pyExec = vi.spyOn(pyreplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "PY_DELEGATE" }],
      details: {},
    } as never);
    const luaExec = vi.spyOn(luareplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "LUA_DELEGATE" }],
      details: {},
    } as never);

    rememberLanguage("js", tmpDir);
    resetLiveLanguageForTests(); // cold cache: routing must come from the persisted hint

    const result = (await polyreplTool.execute(
      "rf796-call",
      { code: "console.log(1)" },
      undefined,
      undefined,
      { cwd: tmpDir },
    )) as { content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> };

    expect(jsExec).toHaveBeenCalledTimes(1);
    expect(pyExec).not.toHaveBeenCalled();
    expect(luaExec).not.toHaveBeenCalled();
    expect(result.content[0]!.text).toBe("JS_DELEGATE");
    expect(result.details.polyreplLanguage).toBe("js");
  });
});
