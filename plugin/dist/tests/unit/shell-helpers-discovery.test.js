// tests/unit/shell-helpers-discovery.test.ts
// RF-SH-006: runtime helper discovery for SHREPL. The agent must be able to
// query the loaded packs from inside the shell REPL (parity with
// helpers.list/help/search/catalog in the other five backends), without any
// host-side round trip.
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { ShellSession } from "../../src/shell/bridge.mjs";
const HELPERS_DIR = resolve(fileURLToPath(import.meta.url), "..", "..", "..", "src", "shell", "helpers");
const live = [];
const dirs = [];
function makeSession() {
    const dir = mkdtempSync(join(tmpdir(), "shrepl-discovery-"));
    dirs.push(dir);
    const session = new ShellSession({ cwd: dir, helpersDirs: [HELPERS_DIR], defaultTimeoutMs: 5000 });
    live.push(session);
    return session;
}
afterEach(() => {
    for (const s of live)
        s.kill("SIGKILL");
    live.length = 0;
    for (const d of dirs)
        rmSync(d, { recursive: true, force: true });
    dirs.length = 0;
});
describe("SHREPL runtime helper discovery (RF-SH-006)", () => {
    it("helpers.catalog groups packs and carries one-line summaries", async () => {
        const r = await makeSession().execute("helpers.catalog");
        expect(r.ok, r.error).toBe(true);
        expect(r.output).toContain("[fs]");
        expect(r.output).toContain("fs_read_file - Read a file to stdout");
        expect(r.output).toContain("[crypto]");
        expect(r.output).toContain("crypto_sha256 - SHA-256 hex digest");
        expect(r.output).toContain("[proc]");
        expect(r.output).toContain("[time]");
    });
    it("helpers.list returns callable names and supports a pack filter", async () => {
        const session = makeSession();
        const all = await session.execute("helpers.list");
        expect(all.ok, all.error).toBe(true);
        expect(all.output).toContain("fs_read_file");
        expect(all.output).toContain("state_set");
        expect(all.output).not.toContain("__polyrepl"); // internals are never discoverable
        const one = await session.execute("helpers.list crypto");
        expect(one.ok, one.error).toBe(true);
        expect(one.output).toContain("crypto_sha256");
        expect(one.output).not.toContain("fs_read_file");
    });
    it("helpers.search matches names, summaries and packs (case-insensitive)", async () => {
        const session = makeSession();
        const byName = await session.execute("helpers.search json");
        expect(byName.ok, byName.error).toBe(true);
        expect(byName.output).toContain("json.json_pretty");
        const bySummary = await session.execute("helpers.search UUID");
        expect(bySummary.ok, bySummary.error).toBe(true);
        expect(bySummary.output).toContain("crypto.crypto_random_uuid");
        const missing = await session.execute("helpers.search definitely-not-a-helper");
        expect(missing.ok).toBe(true);
        expect(missing.output.trim()).toBe("");
    });
    it("helpers.help describes one helper and rejects unknown names", async () => {
        const session = makeSession();
        const help = await session.execute("helpers.help fs_read_file");
        expect(help.ok, help.error).toBe(true);
        expect(help.output).toContain("[fs_read_file] pack=fs file=fs.sh");
        expect(help.output).toContain("Read a file to stdout");
        const bad = await session.execute("helpers.help no_such_helper; echo rc=$?");
        expect(bad.output).toContain("unknown helper 'no_such_helper'");
        expect(bad.output).toContain("rc=1");
    });
    it("usage errors exit non-zero and never poison the session", async () => {
        const session = makeSession();
        const search = await session.execute("helpers.search; echo rc=$?");
        expect(search.output).toContain("usage: helpers.search <keyword>");
        expect(search.output).toContain("rc=2");
        const after = await session.execute("helpers.help state_get");
        expect(after.ok, after.error).toBe(true);
        expect(after.output).toContain("[state_get] pack=state");
    });
    it("POLYREPL_HELPERS_DIR is exported so discovery finds the packs on respawn", async () => {
        const session = makeSession();
        const r = await session.execute('echo "$POLYREPL_HELPERS_DIR"');
        expect(r.ok, r.error).toBe(true);
        expect(r.output.trim()).toBe(HELPERS_DIR);
        // Force a fresh bash process (kill the child itself, not the session
        // object) so the next execute() respawns and re-runs the prelude.
        const pid = await session.execute("echo $$");
        const oldPid = pid.output.trim();
        process.kill(Number(oldPid), "SIGKILL");
        await new Promise((r) => setTimeout(r, 150));
        const fresh = await session.execute("echo $$; helpers.help fs_write_file");
        expect(fresh.ok, fresh.error).toBe(true);
        expect(fresh.output).toContain("[fs_write_file] pack=fs");
        expect(fresh.output.split("\n")[0]).not.toBe(oldPid);
    });
    it("discovery output is plain text (no protocol frames) and does not leak into envelopes", async () => {
        const session = makeSession();
        const r = await session.execute("helpers.catalog | wc -l");
        expect(r.ok, r.error).toBe(true);
        expect(Number(r.output.trim())).toBeGreaterThan(50);
    });
});
