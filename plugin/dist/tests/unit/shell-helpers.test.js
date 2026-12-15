// tests/unit/shell-helpers.test.ts
// SHREPL bundled helpers (RF-SH-005): the *.sh files under src/shell/helpers are
// sourced at session start and expose token-cheap, fail-early wrappers.
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { ShellSession } from "../../src/shell/bridge.mjs";
const HELPERS_DIR = resolve(fileURLToPath(import.meta.url), "..", "..", "..", "src", "shell", "helpers");
const live = [];
const dirs = [];
function makeSession() {
    const dir = mkdtempSync(join(tmpdir(), "shrepl-helpers-"));
    dirs.push(dir);
    const session = new ShellSession({ cwd: dir, helpersDirs: [HELPERS_DIR], defaultTimeoutMs: 5000 });
    live.push(session);
    return { session, dir };
}
afterEach(() => {
    for (const s of live)
        s.kill("SIGKILL");
    live.length = 0;
    for (const d of dirs)
        rmSync(d, { recursive: true, force: true });
    dirs.length = 0;
});
describe("SHREPL bundled helpers (RF-SH-005)", () => {
    it("state_set/state_get/state_has round-trip inside AGENT_STATE", async () => {
        const { session } = makeSession();
        const r = await session.execute('state_set topic demo; echo "v=$(state_get topic) has=$(state_has topic && echo yes || echo no)"');
        expect(r.output).toBe("v=demo has=yes");
    });
    it("fs_write_file/fs_read_file/fs_exists operate on the project tree", async () => {
        const { session, dir } = makeSession();
        const r = await session.execute(`fs_write_file ${dir}/nested/file.txt "hello-shell"; fs_read_file ${dir}/nested/file.txt; fs_exists ${dir}/nested/file.txt && echo EXISTS`);
        expect(r.output).toContain("hello-shell");
        expect(r.output).toContain("EXISTS");
        expect(readFileSync(join(dir, "nested", "file.txt"), "utf8")).toBe("hello-shell");
    });
    it("sh_has detects an installed command and rejects a missing one", async () => {
        const { session } = makeSession();
        const r = await session.execute('sh_has bash && echo HAVE_BASH; sh_has definitely-not-a-real-binary-xyz || echo MISSING');
        expect(r.output).toContain("HAVE_BASH");
        expect(r.output).toContain("MISSING");
    });
    it("path_join/path_dirname/path_basename compute without touching the filesystem", async () => {
        const { session } = makeSession();
        expect((await session.execute('path_join a b c')).output).toBe("a/b/c");
        expect((await session.execute('path_dirname /x/y/z.sh')).output).toBe("/x/y");
        expect((await session.execute('path_basename /x/y/z.sh')).output).toBe("z.sh");
    });
    it("the framework file declares the load sentinel and safe-rm guard", async () => {
        const src = readFileSync(join(HELPERS_DIR, "framework.sh"), "utf8");
        expect(src).toContain("POLYREPL_FRAMEWORK_LOADED=1");
        expect(src).toContain("polyrepl_safe_rm");
        expect(src).toContain("polyrepl_shopt_dump");
        expect(existsSync(join(HELPERS_DIR, "state.sh"))).toBe(true);
    });
});
