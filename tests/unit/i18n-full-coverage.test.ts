/**
 * RF-761 (i18n-2) — iterate every key in BOTH catalogs and assert parity.
 *
 * The i18n subsystem (src/i18n/catalogs/{en-us,pt-br}.ts) MUST carry the same set of keys,
 * otherwise runtime envelope rendering can fall back to a hard-coded English string for a
 * missing translation. This test scans both catalogs and asserts the key sets are equal.
 */
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

function readCatalog(loc: string): Record<string, string> {
  const src = fs.readFileSync(
    path.join(__dirname, "..", "..", "src", "i18n", "catalogs", `${loc}.ts`),
    "utf8",
  );
  const map: Record<string, string> = {};
  const re = /"([^"]+)":\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const k = m[1] ?? "";
    const v = m[2] ?? "";
    if (k && !k.startsWith("_")) map[k] = v;
  }
  return map;
}

describe("i18n catalog parity (RF-761)", () => {
  it("RF-761 en-US and pt-br catalogs expose the same set of keys", () => {
    const en = Object.keys(readCatalog("en-us")).sort();
    const pt = Object.keys(readCatalog("pt-br")).sort();
    const missingInPt = en.filter((k) => !pt.includes(k));
    const missingInEn = pt.filter((k) => !en.includes(k));
    expect(missingInPt).toEqual([]);
    expect(missingInEn).toEqual([]);
  });

  it("RF-761 no key in either catalog is empty", () => {
    for (const loc of ["en-us", "pt-br"]) {
      const cat = readCatalog(loc);
      for (const [k, v] of Object.entries(cat)) {
        expect(v.length, `empty value at ${loc}:${k}`).toBeGreaterThan(0);
      }
    }
  });
});
