// tests/agents-md-i18n-exception.spec.ts
// RF: amendment of AGENTS.md Restriction 13 (en-US official language) to carve
// out the [OUTPUT] envelope, [REFLECTION]/[REFLEXÃO] reasoning prose, and
// section labels when a non-en-US UI locale is configured via
// `.agent/polyrepl-state.json`'s `__polyrepl_ui_locale__` field.
// R2/R4 INVIOLABLE: tests first (this file), patch (AGENTS.md) after.

import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const agentsMdPath = path.resolve(here, "..", "AGENTS.md");

function readAgentsMd(): string {
  return fs.readFileSync(agentsMdPath, "utf8");
}

describe("AGENTS.md i18n exception amendment (Restriction 13)", () => {
  it("RF-I18N-EXC-01: keeps the OFFICIAL LANGUAGE: AMERICAN ENGLISH restriction header", () => {
    const md = readAgentsMd();
    expect(md).toMatch(/OFFICIAL LANGUAGE: AMERICAN ENGLISH \(NON-NEGOTIABLE\)/);
  });

  it("RF-I18N-EXC-02: keeps the SOLE EXCEPTION \u2014 INTERNATIONALIZATION clause", () => {
    const md = readAgentsMd();
    expect(md).toMatch(/SOLE EXCEPTION \u2014 INTERNATIONALIZATION \(i18n\/l10n\)/);
  });

  it("RF-I18N-EXC-03: carves out envelope messages when a non-en-US UI locale is configured", () => {
    const md = readAgentsMd();
    expect(md).toMatch(/__polyrepl_ui_locale__/);
    expect(md).toMatch(/envelope messages.*__polyrepl_ui_locale__/s);
    expect(md).toMatch(/\[REFLECTION\]|\[REFLEX\u00c3\u00a3O\]/);
  });

  it("RF-I18N-EXC-04: keeps authored project artifacts \(code, docs, commits, logs\) in en-US", () => {
    const md = readAgentsMd();
    expect(md).toMatch(/source code, comments, documentation, commit messages, logs/);
  });

  it("RF-I18N-EXC-05: bumped version 1\.6\.0 \u2192 1\.7\.0 in the header", () => {
    const md = readAgentsMd();
    expect(md).toMatch(/\*\*Version\*\*:\s*1\.7\.0/);
  });

  it("RF-I18N-EXC-06: Glossary entry for en-US mentions the locale carve-out", () => {
    const md = readAgentsMd();
    expect(md).toMatch(/\| \*\*en-US\*\* \|.*__polyrepl_ui_locale__/s);
  });
});
