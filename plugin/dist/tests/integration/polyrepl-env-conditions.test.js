// RF-ENV-COND-03 / RF-TURN-IDX-06: through the real polyrepl tool, [ENV] carries the REPL line, then the
// run conditions read from .agent/ state, with a turn index that grows by one per executed turn. Real JS backend.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { polyreplTool, rememberLanguage } from "../../src/tools/polyrepl.js";
import { killAllJsReplForTests } from "../../src/tools/jsrepl.js";
import { useReplScriptMode } from "../helpers/repl-script-mode.js";
import { rememberClmActive } from "../../src/clm/clm-flag.js";
import { rememberLearningActive, rememberLearningMode } from "../../src/repl/learning-flag.js";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-env-cond-"));
afterAll(() => { killAllJsReplForTests(); fs.rmSync(root, { recursive: true, force: true }); });
const envBody = (text) => { const m = /## \[(?:ENV|AMBIENTE)\]\n```text\n([\s\S]*?)\n```/.exec(text); return m ? m[1].split("\n") : []; };
// @slow: real Node bridge.
describe("RF-ENV-COND-03 / RF-TURN-IDX-06 conditions in the live envelope", () => {
    it("RF-ENV-COND-03: [ENV] = REPL line + conditions; consecutive turns get #n and #n+1; flags reflect the state", async () => {
        useReplScriptMode(root);
        rememberLanguage("js", root);
        rememberClmActive("off", root);
        rememberLearningActive(true, root);
        rememberLearningMode("xmeans", root);
        const run = async (id) => {
            const r = await polyreplTool.execute(id, { code: "console.log('ok')", timeout_ms: 60_000 }, undefined, undefined, { cwd: root });
            return envBody(r.content.find((c) => c.type === "text")?.text ?? "");
        };
        const a = await run("env-1");
        const b = await run("env-2");
        expect(a[0]).toMatch(/^lang=js /);
        expect(a[1]).toMatch(/^turn=#\d+ locale=\S+ clm=off learning=on\/xmeans strict-follow=\S+ async=(on|off) goal=off$/);
        const n = Number(/turn=#(\d+)/.exec(a[1])[1]);
        expect(b[1]).toContain("turn=#" + (n + 1) + " ");
        rememberLearningActive(false, root);
        expect((await run("env-3"))[1]).toContain("learning=off");
    }, 180_000);
});
