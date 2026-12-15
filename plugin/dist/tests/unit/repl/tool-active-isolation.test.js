// RF-GOAL-OFF-06: the kill switch must not read the developer's live state file during tests.
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { isPolyreplActive } from "../../../src/repl/tool-active-state.js";
const tmp = (active) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "toolactive-"));
    fs.mkdirSync(path.join(dir, ".agent"));
    fs.writeFileSync(path.join(dir, ".agent", "polyrepl-state.json"), JSON.stringify({ __polyrepl_tool_active__: active }));
    return dir;
};
describe("RF-GOAL-OFF-06: POLYREPL_STATE_ROOT redirects the default state root", () => {
    const saved = process.env.POLYREPL_STATE_ROOT;
    afterEach(() => {
        if (saved === undefined)
            delete process.env.POLYREPL_STATE_ROOT;
        else
            process.env.POLYREPL_STATE_ROOT = saved;
    });
    it.each([[false, false], [true, true], [undefined, true]])("env root with tool_active=%s reads as active=%s when no explicit root is given", (value, expected) => {
        process.env.POLYREPL_STATE_ROOT = tmp(value);
        expect(isPolyreplActive()).toBe(expected);
    });
    it("an explicit projectRoot always wins over the env root", () => {
        process.env.POLYREPL_STATE_ROOT = tmp(false);
        expect(isPolyreplActive(tmp(true))).toBe(true);
    });
    it("the suite-wide setup points the env root at a state-free directory (live .agent/ is never read)", () => {
        expect(process.env.POLYREPL_STATE_ROOT).toBeTruthy();
        expect(process.env.POLYREPL_STATE_ROOT).not.toBe(process.cwd());
    });
});
