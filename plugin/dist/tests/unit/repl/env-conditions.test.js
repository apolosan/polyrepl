// RF-ENV-COND-01..04: the [ENV]/[AMBIENTE] section states, in one terse line under the REPL line, the run
// conditions (turn index, UI locale, CLM, learner on/off + ranker, strict-follow, async, goal).
// RF-TURN-IDX-01..03: every polyrepl turn gets a unique, sequential, per-project index persisted in .agent/.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { conditionsLine, insertEnvConditions } from "../../../src/repl/envelope.js";
import { nextTurnIndex } from "../../../src/repl/turn-index.js";
import { resetLiveLocaleForTests, setLiveLocaleForTests } from "../../../src/i18n/index.js";
const base = { turn: 7, locale: "pt-br", clm: "on", learning: "knn", strictFollow: { reflection: true, recommended_actions: true }, async: false, goal: true };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "turn-index-"));
afterEach(() => resetLiveLocaleForTests());
describe("RF-ENV-COND-01 conditions line", () => {
    it.each([
        [{}, "turn=#7 locale=pt-br clm=on learning=on/knn strict-follow=on async=off goal=on"],
        [{ learning: "xmeans" }, "learning=on/xmeans"],
        [{ learning: false }, "learning=off"],
        [{ clm: "debug" }, "clm=debug"],
        [{ clm: "off" }, "clm=off"],
        [{ strictFollow: { reflection: true, recommended_actions: false } }, "strict-follow=reflection"],
        [{ strictFollow: { reflection: false, recommended_actions: true } }, "strict-follow=actions"],
        [{ strictFollow: { reflection: false, recommended_actions: false } }, "strict-follow=off"],
        [{ async: true, goal: false }, "async=on goal=off"],
        [{ locale: "en-us", turn: 1 }, "turn=#1 locale=en-us"],
    ])("RF-ENV-COND-01: %o → contains %s", (patch, expected) => {
        expect(conditionsLine({ ...base, ...patch })).toContain(expected);
    });
    it("RF-ENV-COND-01: the line is terse — one line, key=value tokens only", () => {
        const line = conditionsLine(base);
        expect(line).not.toContain("\n");
        expect(line.split(" ").every((tok) => /^[a-z-]+=\S+$/.test(tok))).toBe(true);
    });
});
const env = (label, rest = "") => "## [" + label + "]\n```text\nlang=js node=22 rep=bridge polyrepl=1.0.0\n```\n\n## [OUTPUT]\n```text\nok\n```" + rest;
describe("RF-ENV-COND-02 insertion into [ENV]", () => {
    it("RF-ENV-COND-02: the conditions follow the REPL line, which stays first and intact", () => {
        const out = insertEnvConditions(env("ENV"), "turn=#3 clm=on");
        expect(out).toContain("## [ENV]\n```text\nlang=js node=22 rep=bridge polyrepl=1.0.0\nturn=#3 clm=on\n```");
        expect(out.slice(out.indexOf("## [OUTPUT]"))).toBe("## [OUTPUT]\n```text\nok\n```");
    });
    it("RF-ENV-COND-02: pt-br uses the localized [AMBIENTE] label", () => {
        setLiveLocaleForTests("pt-br");
        expect(insertEnvConditions(env("AMBIENTE"), "turn=#4")).toContain("polyrepl=1.0.0\nturn=#4\n```");
    });
    it("RF-ENV-COND-02: an envelope without [ENV] (or a plain result) is returned unchanged", () => {
        const noEnv = "## [OUTPUT]\n```text\nok\n```";
        expect(insertEnvConditions(noEnv, "turn=#1")).toBe(noEnv);
        expect(insertEnvConditions("plain text", "turn=#1")).toBe("plain text");
    });
    it("RF-ENV-COND-02: only the [ENV] section changes even when OUTPUT echoes the ENV header text", () => {
        const out = insertEnvConditions(env("ENV", "\n## [ENV] mentioned"), "turn=#9");
        expect(out.match(/turn=#9/g)).toHaveLength(1);
    });
});
describe("RF-TURN-IDX unique sequential turn index", () => {
    it("RF-TURN-IDX-01: a fresh project starts at 1 and every call adds exactly 1", () => {
        const root = tmp();
        expect(Array.from({ length: 50 }, () => nextTurnIndex(root))).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    });
    it("RF-TURN-IDX-02: the index survives a new reader (persisted under .agent/) and projects never share it", () => {
        const a = tmp(), b = tmp();
        nextTurnIndex(a);
        nextTurnIndex(a);
        expect(nextTurnIndex(b)).toBe(1);
        expect(fs.readFileSync(path.join(a, ".agent", "polyrepl-state.json"), "utf8")).toMatch(/"__polyrepl_turn_seq__":\s*2/);
        expect(nextTurnIndex(a)).toBe(3);
    });
    it("RF-TURN-IDX-03: other persisted keys are preserved, and a corrupt counter restarts safely at 1", () => {
        const root = tmp();
        fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
        fs.writeFileSync(path.join(root, ".agent", "polyrepl-state.json"), JSON.stringify({ keep: "me", __polyrepl_turn_seq__: "garbage" }));
        expect(nextTurnIndex(root)).toBe(1);
        expect(JSON.parse(fs.readFileSync(path.join(root, ".agent", "polyrepl-state.json"), "utf8")).keep).toBe("me");
    });
});
