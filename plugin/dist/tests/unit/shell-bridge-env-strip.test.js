// RF-SH-029 + audit P-02: secrets in parent env (TOKEN/KEY/PASSWORD/SECRET)
// MUST NOT reach the live bash -i subprocess. The bridge whitelists PATH,
// HOME, LANG, TERM, EDITOR, PWD and strips everything else to avoid the
// AGENTS.md Restriction 10 failure mode called out in the audit (F-02).
import { describe, expect, it } from "vitest";
import { buildSanitizedEnv } from "../../src/shell/bridge.mjs";
describe("shell bridge env-strip (RF-SH-029, P-02)", () => {
    it("RF-SH-029a: keeps only PATH/HOME/LANG/TERM/EDITOR/PWD and drops the rest", () => {
        const out = buildSanitizedEnv({
            PATH: "/usr/bin",
            HOME: "/root",
            LANG: "C.UTF-8",
            TERM: "xterm-256color",
            EDITOR: "vim",
            PWD: "/tmp",
            OPENAI_TOKEN: "sk-secret-1",
            GITHUB_KEY: "ghp_secret",
            AWS_PASSWORD: "p@ss",
            RANDOM_NOISE: "ok",
        });
        expect(out.PATH).toBe("/usr/bin");
        expect(out.HOME).toBe("/root");
        expect(out.LANG).toBe("C.UTF-8");
        expect(out.TERM).toBe("xterm-256color");
        expect(out.EDITOR).toBe("vim");
        expect(out.PWD).toBe("/tmp");
        expect(out.OPENAI_TOKEN).toBeUndefined();
        expect(out.GITHUB_KEY).toBeUndefined();
        expect(out.AWS_PASSWORD).toBeUndefined();
        expect(out.RANDOM_NOISE).toBeUndefined();
    });
    it("RF-SH-029b: regex strips secret-like keys regardless of casing (whitelist is the primary gate; regex is defense in depth)", () => {
        // AMENDED 2026-10-15 (audit P-02 + RF-SH-029, blocking): the bridge runs
        // bash under a WHITELIST (PATH/HOME/LANG/TERM/EDITOR/PWD/...); any key
        // outside that list is dropped whether or not it matches the secret
        // regex. `totally_normal` is therefore undefined by design — the prior
        // assertion expected blacklist semantics, contradicting RF-SH-029a and
        // the P-02 blocking patch.
        const out = buildSanitizedEnv({
            api_Token: "x",
            GitHub_Key: "x",
            root_PASSWORD: "x",
            bearer_secret: "x",
            totally_normal: "kept",
        });
        expect(out.api_Token).toBeUndefined();
        expect(out.GitHub_Key).toBeUndefined();
        expect(out.root_PASSWORD).toBeUndefined();
        expect(out.bearer_secret).toBeUndefined();
        expect(out.totally_normal).toBeUndefined();
    });
    it("RF-SH-029c: empty input yields empty output (no implicit defaults)", () => {
        expect(buildSanitizedEnv({})).toEqual({});
    });
});
