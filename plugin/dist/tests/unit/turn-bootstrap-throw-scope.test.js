/**
 * tests/unit/turn-bootstrap-throw-scope.test.ts
 *
 * RF-REPLCORE-02a (jev D5) — F-REPLCORE-02, APPROVED SUBSET ONLY.
 *
 * Shipped defect: `getSession()` runs BEFORE the try whose `finally` owns the
 * session cleanup, so an interpreter that cannot boot (an inert interpreter binary,
 * a broken PYREPL_PYTHON override) leaves the tool without running cleanup at all.
 *
 * The approved contract (jev D5):
 *   1. the bootstrap happens INSIDE the try that owns the cleanup, so `finally`
 *      always runs;
 *   2. the THROW contract is preserved — a bootstrap failure still rejects the
 *      tool call and never becomes a returned envelope;
 *   3. a bootstrap failure is never masked by a cleanup TypeError.
 *
 * EXPLICITLY NOT IN SCOPE (jev D4 = escalate, D7 = do not implement): the
 * F-REPLCORE-02 public-contract unification (thrown Error -> returned envelope).
 * Nothing here asserts that, and nothing here may be satisfied by implementing it.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { luareplTool, resetSessionsForTests as resetLuaSessions } from "../../src/tools/luarepl.js";
import { pyreplTool, resetSessionsForTests as resetPySessions } from "../../src/tools/pyrepl.js";
const ROOT = path.resolve(__dirname, "../..");
const roots = [];
const envKeys = ["LUAREPL_LUA", "PYREPL_PYTHON"];
const savedEnv = new Map();
function tmpRoot() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-bootstrap-"));
    roots.push(dir);
    return dir;
}
function setEnv(key, value) {
    if (!savedEnv.has(key))
        savedEnv.set(key, process.env[key]);
    process.env[key] = value;
}
/** Capture a rejection without letting an unexpected resolution pass as success. */
async function rejection(promise) {
    try {
        const value = await promise;
        throw new Error(`expected a rejection, got a resolved value: ${String(value).slice(0, 200)}`);
    }
    catch (err) {
        if (err instanceof Error)
            return err;
        return new Error(String(err));
    }
}
afterEach(() => {
    for (const [key, value] of savedEnv) {
        if (value === undefined)
            delete process.env[key];
        else
            process.env[key] = value;
    }
    savedEnv.clear();
    for (const key of envKeys)
        delete process.env[key];
    resetLuaSessions();
    resetPySessions();
    for (const dir of roots.splice(0))
        fs.rmSync(dir, { recursive: true, force: true });
});
describe("RF-REPLCORE-02a: a failed bootstrap still rejects (throw contract preserved)", () => {
    it("RF-REPLCORE-02a (lua): an interpreter that cannot initialise rejects, never returns an envelope", async () => {
        const root = tmpRoot();
        // A binary that EXISTS (so the spawn itself succeeds and cannot raise an unhandled
        // `error` event) but never speaks the REPL protocol: the bootstrap fails inside
        // `getSession()`, which is exactly the path that used to sit outside the cleanup try.
        const inertBin = fs.existsSync("/bin/true") ? "/bin/true" : "/usr/bin/true";
        expect(fs.existsSync(inertBin), "the lua leg needs an inert executable").toBe(true);
        setEnv("LUAREPL_LUA", inertBin);
        const err = await rejection(luareplTool.execute("t-boot-lua", { code: "return 1" }, undefined, { cwd: root }));
        // Infrastructure signal survives: the initialisation failed, whoever reported it.
        expect(err.message).toMatch(/failed to initialise REPL|repl process exited|subprocess dead|RF-08/i);
        // D7 sentinel: the call REJECTED. The (unapproved) unification would resolve with an
        // envelope instead, so a resolution here fails the test via `rejection()`.
        expect(err.message).not.toMatch(/Cannot read propert/i);
        expect(err.constructor.name).toBe("Error");
    });
    it("RF-REPLCORE-02a (python): a PYREPL_PYTHON override that cannot import ipykernel rejects with the RF-79 contract", async () => {
        const root = tmpRoot();
        const inertBin = fs.existsSync("/bin/false") ? "/bin/false" : "/usr/bin/false";
        expect(fs.existsSync(inertBin), "the python leg needs an inert executable").toBe(true);
        setEnv("PYREPL_PYTHON", inertBin);
        const err = await rejection(pyreplTool.execute("t-boot-py", { code: "print(1)" }, undefined, { cwd: root }));
        expect(err.message).toMatch(/RF-79|PYREPL_PYTHON/);
        // D7 sentinel: a resolution would mean the failure was converted into an envelope.
        expect(err.message).not.toMatch(/Cannot read propert/i);
        expect(err.constructor.name).toBe("Error");
    });
});
describe("RF-REPLCORE-02a: the acquisition is scoped by the cleanup try", () => {
    const BACKENDS = ["src/tools/luarepl.ts", "src/tools/pyrepl.ts"];
    for (const file of BACKENDS) {
        it(`RF-REPLCORE-02a (${path.basename(file)}): getSession() sits inside the try, not before it`, () => {
            const text = fs.readFileSync(path.join(ROOT, file), "utf8");
            // The shipped defect shape: acquisition at method-body indentation (4 spaces)
            // immediately before the bare `try {`.
            expect(text, `${file} acquires the session outside the cleanup try`).not.toMatch(/^ {4}const session = await getSession\(projectRoot\);/m);
            const lines = text.split("\n");
            const acquireAt = lines.findIndex((line) => line.includes("await getSession(projectRoot)"));
            expect(acquireAt, `${file} must still acquire a session`).toBeGreaterThan(-1);
            const acquireLine = lines[acquireAt] ?? "";
            expect(acquireLine.length).toBeGreaterThan(0);
            const previous = [...lines.slice(0, acquireAt)].reverse().find((line) => line.trim().length > 0) ?? "";
            expect(previous.trim(), `${file}: getSession() must be the FIRST statement of the cleanup try`).toBe("try {");
            const tryIndent = previous.length - previous.trimStart().length;
            const bodyIndent = acquireLine.length - acquireLine.trimStart().length;
            expect(bodyIndent, `${file}: getSession() must be nested inside that try`).toBeGreaterThan(tryIndent);
            // The finally must tolerate a bootstrap that never produced a session.
            expect(text, `${file} must declare a guarded bootstrap handle`).toMatch(/let bootstrap: ReplSession \| undefined;/);
            expect(text, `${file} cleanup must guard the unassigned session`).toContain("bootstrap?.kill()");
        });
    }
});
