// RF-CLM-IDX-01..05: the [CLM] section shows the current CLM context index (block headers), capped at 500 bytes.
import { describe, expect, it } from "vitest";
import { CLM_INDEX_MAX_BYTES, capUtf8, clmIndexText, clmSectionBody } from "../../../src/clm/index-section.js";
import { renderContextDocument } from "../../../src/clm/context-document.js";
import { insertSectionBeforeEnd } from "../../../src/repl/envelope.js";
import type { LiveContextMessage } from "../../../src/clm/types.js";

const msgs = (n: number, body = "x"): LiveContextMessage[] =>
  Array.from({ length: n }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: body + i }) as LiveContextMessage);
const snap = (n: number) => renderContextDocument(msgs(n), { revision: 3, documentSeed: "s" });
const bytes = (s: string) => Buffer.byteLength(s, "utf8");

describe("RF-CLM-IDX-01 index text", () => {
  it("RF-CLM-IDX-01: one header per block, in document order, protected flags kept, never block bodies", () => {
    const text = clmIndexText(snap(3));
    expect(text.split("\n")).toEqual(["[0] user (b-0-user, protected)", "[1] assistant (b-1-assistant)", "[2] user (b-2-user, protected)"]);
    expect(text).not.toContain("x1");
  });
  it("RF-CLM-IDX-01: no snapshot or zero blocks yields an empty index", () => {
    expect(clmIndexText(undefined)).toBe("");
    expect(clmIndexText(snap(0))).toBe("");
  });
});

describe("RF-CLM-IDX-02/03 500-byte cap", () => {
  it("RF-CLM-IDX-02: the cap is 500 bytes", () => expect(CLM_INDEX_MAX_BYTES).toBe(500));
  it.each([0, 1, 499, 500])("RF-CLM-IDX-02: %i ASCII bytes pass through without ellipsis", (n) => {
    const s = "a".repeat(n);
    expect(capUtf8(s)).toBe(s);
  });
  it.each([501, 502, 5000])("RF-CLM-IDX-02: %i ASCII bytes keep exactly the first 500 bytes plus '...'", (n) => {
    const s = Array.from({ length: n }, (_, i) => String(i % 10)).join("");
    expect(capUtf8(s)).toBe(s.slice(0, 500) + "...");
  });
  it.each([["é", 2], ["€", 3], ["😀", 4]] as const)("RF-CLM-IDX-03: multi-byte '%s' (%i B) is never split: valid UTF-8 prefix <= 500 bytes + '...'", (ch, _len) => {
    const s = ch.repeat(400);
    const out = capUtf8(s);
    expect(out.endsWith("...")).toBe(true);
    const prefix = out.slice(0, -3);
    expect(prefix).not.toContain("\uFFFD");
    expect(s.startsWith(prefix)).toBe(true);
    expect(bytes(prefix)).toBeLessThanOrEqual(500);
    expect(bytes(prefix)).toBeGreaterThan(500 - bytes(ch));
  });
  it("RF-CLM-IDX-03: a real index over 500 bytes is cut, one under is shown whole", () => {
    const big = clmIndexText(snap(40));
    expect(bytes(big)).toBeGreaterThan(500);
    expect(clmSectionBody("on", snap(40))).toBe(big.slice(0, 500) + "...");
    expect(clmSectionBody("on", snap(2))).toBe(clmIndexText(snap(2)));
  });
});

describe("RF-CLM-IDX-04 on/off", () => {
  it("RF-CLM-IDX-04: CLM off -> no section body, even with a snapshot", () => {
    expect(clmSectionBody("off", snap(3))).toBeUndefined();
  });
  it.each([["en-us", "(no context index yet)"], ["pt-br", "(índice de contexto ainda vazio)"]] as const)(
    "RF-CLM-IDX-04: CLM on without index -> localized empty notice (%s)", (loc, notice) => {
      expect(clmSectionBody("on", undefined, loc)).toBe(notice);
      expect(clmSectionBody("on", snap(0), loc)).toBe(notice);
    });
});

describe("RF-CLM-IDX-05 placement", () => {
  it("RF-CLM-IDX-05: [CLM] lands right before [END] in a text fence, after earlier sections", () => {
    const env = "## [OUTPUT]\n```text\nok\n```\n\n## [END]\n";
    const out = insertSectionBeforeEnd(env, "CLM", "[0] user (b-0-user, protected)", "en-us");
    expect(out).toBe("## [OUTPUT]\n```text\nok\n```\n\n## [CLM]\n```text\n[0] user (b-0-user, protected)\n```\n\n## [END]\n");
  });
});
