// RF-JSH-19: the JS [HELPERS] preamble must teach the real call contract, in both locales.
import { describe, expect, it } from "vitest";
import { getHelpersPreamble } from "../../src/repl/session.js";
import { enUs } from "../../src/i18n/catalogs/en-us.js";
import { ptBr } from "../../src/i18n/catalogs/pt-br.js";
describe("RF-JSH-19: JS helpers preamble", () => {
    it("RF-JSH-19.1: the js preamble is not the Lua one and teaches await + tuples", () => {
        const js = getHelpersPreamble("js");
        const lua = getHelpersPreamble("lua");
        expect(js).not.toBe(lua);
        expect(js).toMatch(/await/);
        expect(js).toMatch(/helpers\./);
        expect(js).toMatch(/tuple/i);
        expect(js).toMatch(/catalog\(\)/);
    });
    it("RF-JSH-19.2: the js preamble is localized (pt-br differs from en-us)", () => {
        const en = getHelpersPreamble("js", "en-us");
        const pt = getHelpersPreamble("js", "pt-br");
        expect(en).not.toBe(pt);
        expect(pt).toMatch(/await/);
        expect(pt).toMatch(/tupla|tuple/i);
    });
    it("RF-JSH-19.3: both catalogs define the js preamble keys with identical key sets", () => {
        const keys = ["helpers.preamble.js.intro", "helpers.preamble.js.mapping", "helpers.preamble.js.note"];
        for (const key of keys) {
            expect(enUs[key], "en-us missing " + key).toBeTruthy();
            expect(ptBr[key], "pt-br missing " + key).toBeTruthy();
        }
    });
    it("RF-JSH-19.4: the preamble mentions the host-call entry points (RF-JSH-17)", () => {
        const js = getHelpersPreamble("js", "en-us");
        expect(js).toMatch(/llm_query/);
        expect(js).toMatch(/rlm_query/);
    });
});
