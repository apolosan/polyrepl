// RF-188/RF-CACHE regression sentinel: the language hint has exactly ONE key.
// A second key (the pre-1.0 bare `language` left in .agent/polyrepl-state.json by
// 0.26.0) silently divides the source of truth and misleads every reader of the file.
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recallLanguage, rememberLanguage, resetLiveLanguageForTests } from "../../../src/tools/polyrepl.js";

const roots: string[] = [];

function freshRoot(): string {
  const r = mkdtempSync(join(tmpdir(), "polyrepl-langkey-"));
  mkdirSync(join(r, ".agent"), { recursive: true });
  roots.push(r);
  return r;
}

const statePath = (r: string) => join(r, ".agent", "polyrepl-state.json");
const readState = (r: string): Record<string, unknown> => JSON.parse(readFileSync(statePath(r), "utf8")) as Record<string, unknown>;
const languageKeys = (r: string) => Object.keys(readState(r)).filter((k) => /language/i.test(k));

afterEach(() => {
  resetLiveLanguageForTests();
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

describe("RF-188 language hint has a single source of truth", () => {
  it("rememberLanguage persists the hint under exactly one key", () => {
    const r = freshRoot();
    rememberLanguage("julia", r);
    expect(readState(r).__polyrepl_last_used_language__).toBe("julia");
    expect(languageKeys(r)).toEqual(["__polyrepl_last_used_language__"]);
  });

  it("recallLanguage ignores the legacy bare `language` key and reads the canonical one", () => {
    const r = freshRoot();
    writeFileSync(statePath(r), JSON.stringify({ language: "lua" }));
    expect(recallLanguage(r)).toBeNull();
    writeFileSync(statePath(r), JSON.stringify({ language: "lua", __polyrepl_last_used_language__: "lisp" }));
    expect(recallLanguage(r)).toBe("lisp");
  });

  it("a second switch overwrites the same key instead of adding a duplicate", () => {
    const r = freshRoot();
    rememberLanguage("js", r);
    rememberLanguage("shell", r);
    expect(languageKeys(r)).toEqual(["__polyrepl_last_used_language__"]);
    expect(readState(r).__polyrepl_last_used_language__).toBe("shell");
  });
});
