// tests/integration/state-file-cross-language.test.ts
//
// RF-3105 / RF-3104 (+ RF-634 / RF-2005 regression net): `.agent/polyrepl-state.json` is written by
// the TypeScript host (state-file seam) AND by the Python learner (`helpers.learn._merge_state`,
// via `set_top_k` / `set_min_samples`). Each side must read what the other wrote, keep the other's
// keys, and leave the shared file owner-only. Real Python interpreter; deliberately no skips.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { readStateFile, writeStatePatch } from "../../src/repl/state-file.js";
import { rememberLocale, recallLocale, resetLiveLocaleForTests, LOCALE_STATE_KEY } from "../../src/i18n/index.js";
const PY_SRC = path.resolve(fileURLToPath(import.meta.url), "../../../src/python");
const PYTHON = process.env.PYREPL_PYTHON ?? "python3";
const TOP_K = "__polyrepl_learning_top_k__";
const MIN_SAMPLES = "__polyrepl_learning_min_samples__";
let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-xlang-")); resetLiveLocaleForTests(); });
afterEach(() => { resetLiveLocaleForTests(); fs.rmSync(root, { recursive: true, force: true }); });
/** Runs a Python snippet with `learn` and `root` in scope; returns its stdout. */
function py(body) {
    const code = `import sys, json\nsys.path.insert(0, ${JSON.stringify(PY_SRC)})\nfrom helpers import learn\nroot = ${JSON.stringify(root)}\n${body}`;
    const r = spawnSync(PYTHON, ["-I", "-c", code], { encoding: "utf8", timeout: 60_000 });
    expect(r.status, r.stderr).toBe(0);
    return r.stdout.trim();
}
const statePath = () => path.join(root, ".agent", "polyrepl-state.json");
describe("RF-3105 host ⇄ learner shared state file", () => {
    it("RF-634: a Python knob write keeps every key the TS host wrote, and the host reads the knob back", () => {
        writeStatePatch(root, { __polyrepl_last_used_language__: "julia", nested: { a: [1, "ç"] } }, "test");
        rememberLocale("pt-br", root);
        expect(py("print(learn.set_top_k(5, root))")).toBe("5");
        const { state, status } = readStateFile(root);
        expect(status).toBe("ok");
        expect(state).toEqual({
            __polyrepl_last_used_language__: "julia", nested: { a: [1, "ç"] }, [LOCALE_STATE_KEY]: "pt-br", [TOP_K]: 5,
        });
        resetLiveLocaleForTests();
        expect(recallLocale(root)).toBe("pt-br");
    });
    it("RF-2005: a TS host write keeps the Python knobs, and Python resolves them from the host-written file", () => {
        py("learn.set_top_k(6, root); learn.set_min_samples(40, root)");
        writeStatePatch(root, { __polyrepl_tool_active__: false }, "test");
        expect(py("print(json.dumps([learn.top_k(root), learn.min_samples(root)]))")).toBe("[6, 40]");
        expect(readStateFile(root).state).toMatchObject({ [TOP_K]: 6, [MIN_SAMPLES]: 40, __polyrepl_tool_active__: false });
    });
    it("RF-3105: alternating writers twenty times converge to the union of both sides' last values", () => {
        for (let i = 1; i <= 20; i++) {
            writeStatePatch(root, { host_counter: i }, "test");
            py(`learn.set_min_samples(${5 + i}, root)`);
        }
        expect(readStateFile(root).state).toEqual({ host_counter: 20, [MIN_SAMPLES]: 25 });
    });
    it("RF-3104 / RF-3105: whichever side writes last, the shared file stays owner-only with no temp leftovers", () => {
        writeStatePatch(root, { a: 1 }, "test");
        expect(fs.statSync(statePath()).mode & 0o077).toBe(0);
        py("learn.set_top_k(2, root)");
        expect(fs.statSync(statePath()).mode & 0o077).toBe(0);
        expect(fs.readdirSync(path.join(root, ".agent"))).toEqual(["polyrepl-state.json"]);
    });
    it("RF-SF-07: a Python write over a corrupt host file yields a valid object the host reads as `ok`", () => {
        fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
        fs.writeFileSync(statePath(), "[1, 2");
        py("learn.set_top_k(3, root)");
        expect(readStateFile(root)).toEqual({ state: { [TOP_K]: 3 }, status: "ok" });
    });
});
