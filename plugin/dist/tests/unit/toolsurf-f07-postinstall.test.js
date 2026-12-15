// TOOLSURF-F07: the postinstall hook must record its outcome.
//
// The ~150 MB Julia/SBCL background download ran with stdio:ignore and all
// errors swallowed, so an offline failure was invisible later. The hook must
// record __polyrepl_binaries_postinstall__ = ok|failed in the polyrepl state
// file, and `/polyrepl binaries status` must report it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { handleBinariesSubcommand } from "../../src/repl/toolchain-bootstrap.js";
const MARKER = "__polyrepl_binaries_postinstall__";
const script = path.resolve(__dirname, "..", "..", "scripts", "postinstall.mjs");
let tmpDir = "";
function runPostinstall(stateDir, cliOverride) {
    execFileSync(process.execPath, [script], {
        env: {
            ...process.env,
            POLYREPL_POSTINSTALL_STATE_DIR: stateDir,
            POLYREPL_POSTINSTALL_CLI_OVERRIDE: cliOverride,
        },
        stdio: "pipe",
        timeout: 60000,
    });
}
function readMarker(stateDir) {
    const file = path.join(stateDir, "polyrepl-state.json");
    if (!fs.existsSync(file))
        return undefined;
    return JSON.parse(fs.readFileSync(file, "utf8"))[MARKER];
}
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "toolsurf-f07-"));
});
afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
});
describe("TOOLSURF-F07 postinstall marker", () => {
    it("TOOLSURF-F07: a failed download is recorded as failed in the state file", () => {
        const failCli = path.join(tmpDir, "fail-cli.mjs");
        fs.writeFileSync(failCli, "process.exit(1);\n");
        const stateDir = path.join(tmpDir, "state-fail");
        runPostinstall(stateDir, failCli);
        expect(readMarker(stateDir)).toBe("failed");
    });
    it("TOOLSURF-F07: a successful download is recorded as ok in the state file", () => {
        const okCli = path.join(tmpDir, "ok-cli.mjs");
        fs.writeFileSync(okCli, "process.exit(0);\n");
        const stateDir = path.join(tmpDir, "state-ok");
        runPostinstall(stateDir, okCli);
        expect(readMarker(stateDir)).toBe("ok");
    });
    it("TOOLSURF-F07: binaries status reports the recorded postinstall marker", async () => {
        const projectRoot = path.join(tmpDir, "proj");
        fs.mkdirSync(path.join(projectRoot, ".agent"), { recursive: true });
        fs.writeFileSync(path.join(projectRoot, ".agent", "polyrepl-state.json"), JSON.stringify({ [MARKER]: "failed" }));
        const out = await handleBinariesSubcommand(["status"], {
            projectRoot: projectRoot,
            deps: {
                platform: "linux",
                arch: "x64",
                env: { ...process.env, POLYREPL_TOOLCHAIN_DIR: path.join(tmpDir, "tc") },
                home: tmpDir,
                now: () => Date.now(),
                fs: {
                    existsSync: fs.existsSync,
                    mkdirSync: fs.mkdirSync,
                    readFileSync: fs.readFileSync,
                    writeFileSync: fs.writeFileSync,
                    rmSync: fs.rmSync,
                    renameSync: fs.renameSync,
                    statSync: fs.statSync,
                    readdirSync: fs.readdirSync,
                },
            },
        });
        expect(out.message).toContain("postinstall");
        expect(out.message).toContain("failed");
    });
});
