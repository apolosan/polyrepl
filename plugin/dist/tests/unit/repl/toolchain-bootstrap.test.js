// tests/unit/repl/toolchain-bootstrap.test.ts
//
// RF-BIN-01..RF-BIN-12: automatic Julia/SBCL provisioning. The battery is
// hermetic: downloads, extraction and package managers are injected, so no
// network or real toolchain is required.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyProvisionedEnv, handleBinariesSubcommand, isAutoProvisionDisabled, isThrottled, provision, readProvisionState, resolveTargets, RETRY_WINDOW_MS, toolchainRoot, writeProvisionState, } from "../../../src/repl/toolchain-bootstrap.js";
function makeDeps(opts) {
    const fetches = [];
    const runs = [];
    const whichMap = new Map(Object.entries(opts.which ?? {}));
    // RF-BIN-05/07 assert the PROVISIONED path; an ambient POLYREPL_JULIA/POLYREPL_SBCL
    // in the host environment is a user override (RF-BIN-09) and must not leak in.
    // A caller-supplied env stays authoritative (the RF-BIN-09 case passes one).
    const baseEnv = { ...(opts.env ?? process.env) };
    if (opts.env === undefined) {
        delete baseEnv.POLYREPL_JULIA;
        delete baseEnv.POLYREPL_SBCL;
    }
    const deps = {
        platform: opts.platform ?? "linux",
        arch: opts.arch ?? "x64",
        env: { ...baseEnv, POLYREPL_TOOLCHAIN_DIR: opts.root },
        home: opts.root,
        now: opts.now ?? (() => Date.now()),
        fs: { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, renameSync, statSync, readdirSync },
        fetchToFile: async (url, dest, { onProgress }) => {
            fetches.push(url);
            if (opts.failFetchMatching && url.includes(opts.failFetchMatching))
                throw new Error("network down");
            onProgress?.(1);
            writeFileSync(dest, "archive-bytes");
        },
        run: async (cmd, args, runOpts) => {
            runs.push({ cmd, args });
            if (cmd === "tar") {
                const staging = args[args.indexOf("-C") + 1];
                const extracted = join(staging, "extract-root");
                mkdirSync(extracted, { recursive: true });
                if (args.includes("-xzf")) {
                    mkdirSync(join(extracted, "bin"), { recursive: true });
                    writeFileSync(join(extracted, "bin", "julia"), "#!/bin/sh\n");
                }
                else {
                    writeFileSync(join(extracted, "install.sh"), "#!/bin/sh\n");
                }
                return { code: 0, stdout: "", stderr: "" };
            }
            if (cmd === "sh" && args[0] === "install.sh") {
                const target = String(runOpts?.env?.INSTALL_ROOT ?? "");
                mkdirSync(join(target, "bin"), { recursive: true });
                writeFileSync(join(target, "bin", "sbcl"), "#!/bin/sh\n");
                return { code: 0, stdout: "", stderr: "" };
            }
            return { code: 1, stdout: "", stderr: `unexpected: ${cmd}` };
        },
        which: (bin) => whichMap.get(bin) ?? null,
    };
    return { deps, fetches, runs, whichMap };
}
let root = "";
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "polyrepl-toolchain-"));
});
afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});
describe("RF-BIN-01..03: platform resolution and opt-out", () => {
    it("RF-BIN-01: linux/x64 and darwin/arm64 map to pinned official targets", () => {
        const linux = resolveTargets("linux", "x64", {});
        expect(linux.map((target) => target.id).sort()).toEqual(["julia", "sbcl"]);
        expect(linux.find((target) => target.id === "julia").url).toContain("julia-1.10.10-linux-x86_64.tar.gz");
        expect(linux.find((target) => target.id === "sbcl").url).toContain("sbcl-2.4.0-x86-64-linux-binary.tar.bz2");
        const darwin = resolveTargets("darwin", "arm64", {});
        expect(darwin.find((target) => target.id === "julia").url).toContain("macaarch64.tar.gz");
        expect(resolveTargets("win32", "x64", {})).toEqual([]);
    });
    it("RF-BIN-02: POLYREPL_JULIA_URL / POLYREPL_SBCL_URL override the pinned URLs", () => {
        const targets = resolveTargets("linux", "x64", {
            POLYREPL_JULIA_URL: "https://mirror.test/julia.tgz",
            POLYREPL_SBCL_URL: "https://mirror.test/sbcl.bz2",
        });
        expect(targets.find((target) => target.id === "julia").url).toBe("https://mirror.test/julia.tgz");
        expect(targets.find((target) => target.id === "sbcl").url).toBe("https://mirror.test/sbcl.bz2");
    });
    it("RF-BIN-03: POLYREPL_AUTOINSTALL_BINARIES=0 disables the background bootstrap only", () => {
        expect(isAutoProvisionDisabled({ POLYREPL_AUTOINSTALL_BINARIES: "0" })).toBe(true);
        expect(isAutoProvisionDisabled({ POLYREPL_AUTOINSTALL_BINARIES: "off" })).toBe(true);
        expect(isAutoProvisionDisabled({ POLYREPL_AUTOINSTALL_BINARIES: "1" })).toBe(false);
        expect(isAutoProvisionDisabled({})).toBe(false);
    });
    it("RF-BIN-04: toolchainRoot honours POLYREPL_TOOLCHAIN_DIR, XDG_DATA_HOME and win32", () => {
        expect(toolchainRoot({ POLYREPL_TOOLCHAIN_DIR: "/custom/tc" }, "/home/u", "linux")).toBe("/custom/tc");
        expect(toolchainRoot({ XDG_DATA_HOME: "/xdg" }, "/home/u", "linux")).toBe(join("/xdg", "polyrepl", "toolchains"));
        expect(toolchainRoot({}, "", "win32")).toBeNull();
        expect(toolchainRoot({ LOCALAPPDATA: "C:\\Local" }, "", "win32")).toContain("polyrepl");
    });
});
describe("RF-BIN-05..09: provisioning", () => {
    it("RF-BIN-05: installs both tarballs, records state and applies the env overrides", async () => {
        const { deps, fetches } = makeDeps({ root });
        const report = await provision({ force: true }, deps);
        expect(fetches).toHaveLength(2);
        expect(report.results.map((result) => `${result.tool}:${result.status}`).sort()).toEqual(["julia:installed", "sbcl:installed"]);
        expect(report.results.every((result) => result.strategy === "tarball")).toBe(true);
        expect(deps.env.POLYREPL_JULIA).toBe(join(root, "julia-1.10.10", "bin", "julia"));
        expect(deps.env.POLYREPL_SBCL).toBe(join(root, "sbcl-2.4.0", "bin", "sbcl"));
        expect(existsSync(deps.env.POLYREPL_JULIA)).toBe(true);
        expect(existsSync(deps.env.POLYREPL_SBCL)).toBe(true);
        const state = readProvisionState(root, deps);
        expect(state.tools.julia?.strategy).toBe("tarball");
        expect(state.tools.sbcl?.version).toBe("2.4.0");
    });
    it("RF-BIN-06: a second run reuses the recorded toolchains (no new downloads)", async () => {
        const first = makeDeps({ root });
        await provision({ force: true }, first.deps);
        const second = makeDeps({ root });
        const report = await provision({ force: true }, second.deps);
        expect(second.fetches).toHaveLength(0);
        expect(report.results.every((result) => result.status === "ready")).toBe(true);
    });
    it("RF-BIN-07: a system binary on PATH is used without downloading", async () => {
        const fakeBin = join(root, "fake-bin", "julia");
        mkdirSync(join(root, "fake-bin"), { recursive: true });
        writeFileSync(fakeBin, "#!/bin/sh\n");
        const { deps, fetches } = makeDeps({ root, which: { julia: fakeBin } });
        const report = await provision({ force: true }, deps);
        expect(report.results.find((result) => result.tool === "julia")).toMatchObject({ status: "ready", path: fakeBin, strategy: "path" });
        expect(fetches).toHaveLength(1); // only SBCL
        // The PATH finding is persisted so env/status surfaces see it.
        expect(readProvisionState(root, deps).tools.julia).toMatchObject({ path: fakeBin, strategy: "path" });
        expect(deps.env.POLYREPL_JULIA).toBe(fakeBin);
    });
    it("RF-BIN-08: a failed download records last_error and is throttled until forced", async () => {
        const now = { value: 1_000_000 };
        const clock = () => now.value;
        const first = makeDeps({ root, failFetchMatching: "julia", now: clock });
        const report = await provision({ force: true }, first.deps);
        const julia = report.results.find((result) => result.tool === "julia");
        expect(julia.status).toBe("failed");
        expect(julia.reason).toContain("network down");
        expect(readProvisionState(root, first.deps).tools.julia?.last_error).toContain("network down");
        // Within the retry window: skipped without a new attempt.
        const throttled = makeDeps({ root, now: clock });
        const second = await provision({}, throttled.deps);
        expect(second.results.find((result) => result.tool === "julia").status).toBe("skipped");
        expect(throttled.fetches).toHaveLength(0);
        expect(isThrottled(readProvisionState(root, first.deps).tools.julia, now.value)).toBe(true);
        // Forced and past the window: attempts again.
        now.value += RETRY_WINDOW_MS + 1;
        const retry = makeDeps({ root, now: clock, failFetchMatching: "julia" });
        const third = await provision({ force: true }, retry.deps);
        expect(third.results.find((result) => result.tool === "julia").status).toBe("failed");
        expect(retry.fetches).toHaveLength(1);
    });
    it("RF-BIN-09: applyProvisionedEnv sets the overrides unless the user already set them", () => {
        writeProvisionState(root, {
            version: 1,
            tools: {
                julia: { path: join(root, "julia-1.10.10", "bin", "julia"), version: "1.10.10" },
                sbcl: { path: join(root, "sbcl-2.4.0", "bin", "sbcl"), version: "2.4.0" },
            },
        });
        mkdirSync(join(root, "julia-1.10.10", "bin"), { recursive: true });
        mkdirSync(join(root, "sbcl-2.4.0", "bin"), { recursive: true });
        writeFileSync(join(root, "julia-1.10.10", "bin", "julia"), "x");
        writeFileSync(join(root, "sbcl-2.4.0", "bin", "sbcl"), "x");
        const env = { POLYREPL_TOOLCHAIN_DIR: root };
        const applied = applyProvisionedEnv(env, makeDeps({ root, env }).deps);
        expect(applied.sort()).toEqual(["julia", "sbcl"]);
        expect(env.POLYREPL_JULIA).toContain("julia-1.10.10");
        const userSet = { POLYREPL_TOOLCHAIN_DIR: root, POLYREPL_JULIA: "/my/julia" };
        applyProvisionedEnv(userSet, makeDeps({ root, env: userSet }).deps);
        expect(userSet.POLYREPL_JULIA).toBe("/my/julia");
    });
    it("RF-BIN-09: provision() never overwrites a user-supplied tool override", async () => {
        // The operator pointed POLYREPL_JULIA at their own build. The provisioning loop
        // used to export the resolved path BEFORE applyProvisionedEnv ran, so the user's
        // override was lost; RF-BIN-09 makes the user authoritative, while RF-BIN-05/07
        // keep the provisioner authoritative for every tool the user did NOT override.
        const userEnv = { POLYREPL_TOOLCHAIN_DIR: root, POLYREPL_JULIA: "/my/julia" };
        const { deps, fetches } = makeDeps({ root, env: userEnv });
        const report = await provision({ force: true }, deps);
        expect(report.results.map((result) => `${result.tool}:${result.status}`).sort()).toEqual([
            "julia:installed",
            "sbcl:installed",
        ]);
        expect(deps.env.POLYREPL_JULIA, "the user's Julia override was overwritten").toBe("/my/julia");
        expect(deps.env.POLYREPL_SBCL).toBe(join(root, "sbcl-2.4.0", "bin", "sbcl"));
        // Both tools were still provisioned and recorded: only the env export was skipped.
        expect(fetches).toHaveLength(2);
        const state = readProvisionState(root, deps);
        expect(state.tools.julia?.strategy).toBe("tarball");
        expect(state.tools.sbcl?.version).toBe("2.4.0");
    });
});
describe("RF-BIN-10..11: command surface and unsupported platforms", () => {
    it("RF-BIN-10: /polyrepl binaries status reports the root and the missing tools", async () => {
        const out = await handleBinariesSubcommand(["status"], { deps: makeDeps({ root }).deps });
        expect(out.ok).toBe(true);
        expect(out.message).toContain(`root=${root}`);
        expect(out.message).toContain("not provisioned");
    });
    it("RF-BIN-11: an unsupported platform fails soft with a precise reason", async () => {
        const { deps } = makeDeps({ root, platform: "win32" });
        const report = await provision({ force: true }, deps);
        expect(report.results.every((result) => result.status === "failed")).toBe(true);
        expect(report.results[0].reason).toContain("no official build");
    });
});
