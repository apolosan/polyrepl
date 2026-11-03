// TOOLSURF-F04: the typesafeai api-key prompt must be i18n-routed.
//
// The literal "Enter TYPESAFE_API_KEY: " bypassed t(), so the prompt stayed
// English under pt-br. The key must exist in BOTH catalogs and the rendered
// prompt must come from t().
import { describe, expect, it } from "vitest";
import { CATALOGS, t } from "../../src/i18n/index.js";
import { handleTypesafeaiSubcommand } from "../../src/tools/typesafeai-toggle.js";

describe("TOOLSURF-F04 typesafeai prompt i18n", () => {
  it("TOOLSURF-F04: api-key prompt lives in both catalogs and renders via t()", () => {
    const key = "typesafeai.prompt.apiKey";
    expect(CATALOGS["en-us"][key], "missing en-us key").toBeTruthy();
    expect(CATALOGS["pt-br"][key], "missing pt-br key").toBeTruthy();
    const seen: string[] = [];
    const ctx = {
      mode: "tui",
      ui: {
        notify: (m: string) => {
          seen.push(m);
        },
        setStatus: () => {},
        onTerminalInput: () => () => {},
      },
    };
    handleTypesafeaiSubcommand(["api-key"], ctx as never);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]).toBe(t(key));
  });
});
