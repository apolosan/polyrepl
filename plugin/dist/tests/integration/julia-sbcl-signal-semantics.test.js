// tests/integration/julia-sbcl-signal-semantics.test.ts
//
// RF-3103 (+ RF-JR / RF-LP session-cleanup regression net): using a Julia or SBCL session must not
// change how the HOST process reacts to signals. A host process opens a session (fake interpreter,
// so the case is about the host, not the language), runs one turn, then signals itself. The
// interpreter child must never outlive the host in any of the exit paths.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeCode, writeFakeFrameRepl } from "../helpers/fake-frame-repl.js";
const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");
const BACKENDS = [
    { name: "Julia", module: "src/repl/julia-session.ts", getter: "getJuliaSession", envVar: "POLYREPL_JULIA", prefix: "JULIAREPL" },
    { name: "SBCL", module: "src/repl/sbcl-session.ts", getter: "getSbclSession", envVar: "POLYREPL_SBCL", prefix: "LISPREPL" },
];
let dir;
let fake;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "polyrepl-signal-")); fake = writeFakeFrameRepl(); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch {
        return false;
    }
}
async function waitDead(pid, ms = 3000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (!alive(pid))
            return true;
        await new Promise((r) => setTimeout(r, 25));
    }
    return !alive(pid);
}
/** Runs a host process that opens a session, completes one turn, then performs `ending`. */
function runHost(b, ending, tag) {
    const pidFile = join(dir, `${b.name}-${tag}.pid`);
    const script = join(dir, `${b.name}-${tag}.ts`);
    const turn = fakeCode({ text: `<<${b.prefix}:{N}:OK:turn-ok>>\n` });
    writeFileSync(script, [
        `import { ${b.getter} } from ${JSON.stringify(join(ROOT, b.module))};`,
        `const s = ${b.getter}("signal-host-root");`,
        `const r = await s.execute(${JSON.stringify(turn)}, 5000);`,
        `console.log("TURN", r.ok, r.value);`,
        ending,
        `setTimeout(() => { console.log("SURVIVED"); process.exit(0); }, 1500);`,
    ].join("\n"));
    const result = spawnSync("bun", [script], {
        cwd: ROOT, encoding: "utf8", timeout: 30_000,
        env: { ...process.env, [b.envVar]: fake, FAKE_PID_FILE: pidFile },
    });
    const childPid = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : NaN;
    return { result, childPid };
}
describe.each(BACKENDS)("$name session: host signal semantics", (b) => {
    // ---- regression net (green before and after) ----
    it("RF-JR-31 / RF-LP-31: a normal host exit after a turn reaps the interpreter child", async () => {
        const { result, childPid } = runHost(b, `process.exit(0);`, "exit");
        expect(result.stdout).toContain("TURN true turn-ok");
        expect(result.status).toBe(0);
        expect(Number.isInteger(childPid)).toBe(true);
        expect(await waitDead(childPid)).toBe(true);
    });
    // ---- RF-3103 (RED before the fix) ----
    it.each(["SIGTERM", "SIGINT"])("RF-3103: %s keeps its default meaning — the host terminates and the child does not survive it", async (sig) => {
        const { result, childPid } = runHost(b, `process.kill(process.pid, ${JSON.stringify(sig)});`, sig);
        expect(result.stdout).toContain("TURN true turn-ok");
        expect(result.stdout).not.toContain("SURVIVED");
        expect(result.signal).toBe(sig);
        expect(await waitDead(childPid)).toBe(true);
    });
});
