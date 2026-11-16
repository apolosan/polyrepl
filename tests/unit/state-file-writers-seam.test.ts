// tests/unit/state-file-writers-seam.test.ts
//
// RF-3104 (+ RF-SF-07 / RF-634 / RF-188 / RF-189 / RF-309 / RF-323 / RF-SH-020 regression net):
// every writer of the SHARED `.agent/polyrepl-state.json` Memento store goes through ONE
// discipline. The table drives the same scenarios over all eight writers, so a writer that
// drifts from the seam fails here by name.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  rememberLanguage, recallLanguage, resetLiveLanguageForTests,
  rememberToolActive, recallToolActive,
  rememberIntelligenceV1, recallIntelligenceV1, resetLiveIntelligenceV1ForTests,
  rememberBuiltinUserPref, recallBuiltinUserPref,
  rememberExtensionUserPref, recallExtensionUserPref,
} from "../../src/tools/polyrepl.js";
import { rememberLocale, recallLocale, resetLiveLocaleForTests, LOCALE_STATE_KEY } from "../../src/i18n/index.js";
import { rememberClmActive, recallClmActive, CLM_ACTIVE_KEY } from "../../src/clm/clm-flag.js";
import {
  rememberUnsafeConfirm, recallUnsafeConfirm, consumeUnsafeConfirm, SHELL_UNSAFE_CONFIRM_KEY,
} from "../../src/repl/unsafe-confirm.js";

interface Writer {
  name: string;
  key: string;
  /** Writes a value that differs from the default reading. */
  write: (root: string) => void;
  expected: unknown;
  /** Recall through the module's own reader, with caches dropped (cold process view). */
  recall: (root: string) => unknown;
}

function dropCaches(): void {
  resetLiveLanguageForTests();
  resetLiveIntelligenceV1ForTests();
  resetLiveLocaleForTests();
}

const WRITERS: Writer[] = [
  { name: "language hint (rememberLanguage)", key: "__polyrepl_last_used_language__",
    write: (r) => rememberLanguage("julia", r), expected: "julia",
    recall: (r) => { dropCaches(); return recallLanguage(r); } },
  { name: "tool-active flag (rememberToolActive)", key: "__polyrepl_tool_active__",
    write: (r) => rememberToolActive(false, r), expected: false,
    recall: (r) => recallToolActive(r) },
  { name: "intelligence v1 flag (rememberIntelligenceV1)", key: "__polyrepl_intelligence_v1__",
    write: (r) => rememberIntelligenceV1(true, r), expected: true,
    recall: (r) => { dropCaches(); return recallIntelligenceV1(r); } },
  { name: "builtin user pref (rememberBuiltinUserPref)", key: "__polyrepl_builtin_user_pref__",
    write: (r) => rememberBuiltinUserPref(true, r), expected: true,
    recall: (r) => recallBuiltinUserPref(r) },
  { name: "extension user pref (rememberExtensionUserPref)", key: "__polyrepl_extension_user_pref__",
    write: (r) => rememberExtensionUserPref(false, r), expected: false,
    recall: (r) => recallExtensionUserPref(r) },
  { name: "UI locale (rememberLocale)", key: LOCALE_STATE_KEY,
    write: (r) => rememberLocale("pt-br", r), expected: "pt-br",
    recall: (r) => { dropCaches(); return recallLocale(r); } },
  { name: "CLM mode (rememberClmActive)", key: CLM_ACTIVE_KEY,
    write: (r) => rememberClmActive("debug", r), expected: "debug",
    recall: (r) => recallClmActive(r) },
  { name: "shell unsafe confirmation (rememberUnsafeConfirm)", key: SHELL_UNSAFE_CONFIRM_KEY,
    write: (r) => rememberUnsafeConfirm(r), expected: true,
    recall: (r) => recallUnsafeConfirm(r) },
];

const SIBLINGS: Record<string, unknown> = {
  __sibling_string__: "keep-me",
  __sibling_number__: 7,
  __sibling_nested__: { deep: [1, { x: "y" }] },
  __sibling_null__: null,
  __sibling_unicode__: "ação 🚀",
};

let root: string;
let warn: ReturnType<typeof vi.spyOn>;
const statePath = (): string => path.join(root, ".agent", "polyrepl-state.json");
const readJson = (): unknown => JSON.parse(fs.readFileSync(statePath(), "utf8"));
const seed = (body: string): void => {
  fs.mkdirSync(path.dirname(statePath()), { recursive: true });
  fs.writeFileSync(statePath(), body);
};
const warnText = (): string => warn.mock.calls.map((c) => c.map(String).join(" ")).join("\n");

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-sfw-"));
  dropCaches();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
  dropCaches();
  fs.rmSync(root, { recursive: true, force: true });
});

describe.each(WRITERS)("RF-3104 state writer: $name", (w) => {
  // ---- regression net: behaviour that holds before AND after the seam migration ----

  it("RF-634: creates .agent/ and persists its key into a project that has no state yet", () => {
    w.write(root);
    expect((readJson() as Record<string, unknown>)[w.key]).toEqual(w.expected);
    expect(w.recall(root)).toEqual(w.expected);
  });

  it("RF-SF-07(a): merges into the on-disk state, so every sibling key survives byte-for-value", () => {
    seed(JSON.stringify(SIBLINGS));
    w.write(root);
    const after = readJson() as Record<string, unknown>;
    expect(after).toEqual({ ...SIBLINGS, [w.key]: w.expected });
  });

  it("RF-188: an unparsable body is reported, then replaced by a state that holds the new value", () => {
    seed("{ this is : not json");
    w.write(root);
    expect(warn).toHaveBeenCalled();
    expect((readJson() as Record<string, unknown>)[w.key]).toEqual(w.expected);
  });

  it("RF-188: an I/O failure (.agent is a FILE) is reported and never thrown into the caller", () => {
    fs.writeFileSync(path.join(root, ".agent"), "not a directory");
    expect(() => w.write(root)).not.toThrow();
    expect(warn).toHaveBeenCalled();
  });

  it("RF-SF-07: a successful write leaves no temporary file behind in .agent/", () => {
    seed(JSON.stringify(SIBLINGS));
    w.write(root);
    w.write(root);
    expect(fs.readdirSync(path.join(root, ".agent")).sort()).toEqual(["polyrepl-state.json"]);
  });

  // ---- RF-3104: the seam discipline every writer must share (RED before the migration) ----

  it.each([
    ["null", "null"],
    ["an array", "[1,2,3]"],
    ["a number", "42"],
    ["a string", '"just a string"'],
    ["a boolean", "true"],
  ])("RF-3104 / RF-SF-07(b,d): a JSON body that is %s is CORRUPT yet still receives the write", (_shape, body) => {
    seed(body);
    w.write(root);
    const after = readJson();
    expect(after !== null && typeof after === "object" && !Array.isArray(after)).toBe(true);
    expect((after as Record<string, unknown>)[w.key]).toEqual(w.expected);
    expect(w.recall(root)).toEqual(w.expected);
  });

  it("RF-3104 / RF-SF-07(c): a non-object body is VISIBLE — the warning names the shape found", () => {
    seed("[]");
    w.write(root);
    expect(warnText()).toMatch(/does not hold a JSON object \(found an array\)/);
  });

  it("RF-3104: the write is atomic — the state file is REPLACED (new inode), never rewritten in place", () => {
    seed(JSON.stringify(SIBLINGS));
    const before = fs.statSync(statePath()).ino;
    // A reader that opened the old file keeps seeing a complete, consistent document.
    const heldLink = path.join(root, "held-by-reader.json");
    fs.linkSync(statePath(), heldLink);
    w.write(root);
    expect(fs.statSync(statePath()).ino).not.toBe(before);
    expect(JSON.parse(fs.readFileSync(heldLink, "utf8"))).toEqual(SIBLINGS);
  });

  it("RF-3104: the state file is owner-only (no group/other permission bits)", () => {
    w.write(root);
    expect(fs.statSync(statePath()).mode & 0o077).toBe(0);
  });
});

describe("RF-3104 cross-writer composition", () => {
  it("RF-634: all eight writers in sequence leave ONE state holding every key plus the siblings", () => {
    seed(JSON.stringify(SIBLINGS));
    for (const w of WRITERS) w.write(root);
    const after = readJson() as Record<string, unknown>;
    for (const w of WRITERS) expect(after[w.key], w.name).toEqual(w.expected);
    for (const [k, v] of Object.entries(SIBLINGS)) expect(after[k], k).toEqual(v);
  });

  it("RF-634: interleaving writers in reverse order converges to the same state", () => {
    for (const w of [...WRITERS].reverse()) w.write(root);
    const reversed = readJson();
    fs.rmSync(path.join(root, ".agent"), { recursive: true, force: true });
    for (const w of WRITERS) w.write(root);
    expect(readJson()).toEqual(reversed);
  });

  it("RF-3104: a writer recovering a corrupt `null` body never resurrects garbage for its neighbours", () => {
    seed("null");
    rememberToolActive(false, root);
    rememberLocale("pt-br", root);
    rememberClmActive("off", root);
    expect(readJson()).toEqual({
      __polyrepl_tool_active__: false, [LOCALE_STATE_KEY]: "pt-br", [CLM_ACTIVE_KEY]: "off",
    });
  });
});

describe("RF-SH-020 one-shot consumption keeps the shared-store discipline", () => {
  it("consume returns true exactly once per arming and preserves sibling keys", () => {
    seed(JSON.stringify(SIBLINGS));
    rememberUnsafeConfirm(root);
    expect(consumeUnsafeConfirm(root)).toBe(true);
    expect(consumeUnsafeConfirm(root)).toBe(false);
    expect(readJson()).toEqual({ ...SIBLINGS, [SHELL_UNSAFE_CONFIRM_KEY]: false });
  });

  it("RF-3104: consuming over an `[]` body fails safe (nothing armed) without throwing", () => {
    seed("[]");
    expect(() => consumeUnsafeConfirm(root)).not.toThrow();
    expect(recallUnsafeConfirm(root)).toBe(false);
  });
});

describe("RF-SH-005 shell opt-in flag rides on the language writer", () => {
  it("switching to shell sets the opt-in flag, switching away clears it, siblings intact", () => {
    seed(JSON.stringify(SIBLINGS));
    rememberLanguage("shell", root);
    expect((readJson() as Record<string, unknown>).__polyrepl_shell_active__).toBe(true);
    rememberLanguage("python", root);
    expect(readJson()).toEqual({
      ...SIBLINGS, __polyrepl_last_used_language__: "python", __polyrepl_shell_active__: false,
    });
  });

  it("a project that never opted into shell gets no shell key (legacy byte shape)", () => {
    rememberLanguage("lua", root);
    expect(Object.keys(readJson() as object)).toEqual(["__polyrepl_last_used_language__"]);
  });
});
