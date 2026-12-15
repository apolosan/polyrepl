// tests/unit/repl/backend-seam-julia-sbcl.test.ts
//
// RF-SEAM-02 / RF-SEAM-03 (PLAN_ASYNC_MODE §3.1-§3.3, §6 items 1-2): Julia and
// Common Lisp/SBCL join the InterpreterBackend seam through a SESSION PORT, not
// by faking host-injected code generation. The two backends keep exactly the
// parts that apply to a bridge that owns its own wire protocol, and they DECLARE
// that ownership (`ownsProtocol`) instead of returning empty strings from methods
// that make no sense for them.
//
// The negative half matters as much as the positive: a protocol-owning backend
// handed to the host-injecting ReplSession must fail loudly instead of silently
// receiving a Lua preamble.
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { isHostInjected, requireHostInjected, } from "../../../src/repl/backend.js";
import { JuliaBackend } from "../../../src/repl/backend-julia.js";
import { SbclBackend } from "../../../src/repl/backend-sbcl.js";
import { LuaBackend } from "../../../src/repl/backend-lua.js";
import { PythonBackend } from "../../../src/repl/backend-python.js";
import { JsBackend } from "../../../src/repl/backend-js.js";
import { ReplSession } from "../../../src/repl/session.js";
const REPL_DIR = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = join(REPL_DIR, "..", "..", "..", "src");
/** A throwaway executable that answers the `<bin> --version` discovery probe. */
function writeBannerBin(banner) {
    const dir = mkdtempSync(join(tmpdir(), "polyrepl-seam-bin-"));
    const bin = join(dir, "fake-interpreter");
    writeFileSync(bin, `#!/bin/sh\nprintf '%s\\n' '${banner}'\n`, "utf8");
    chmodSync(bin, 0o755);
    return { dir, bin };
}
const created = [];
afterAll(() => {
    for (const dir of created)
        rmSync(dir, { recursive: true, force: true });
});
const PROTOCOL_OWNING = [
    {
        name: "Julia",
        language: "julia",
        make: () => new JuliaBackend(),
        bridge: join(SRC_DIR, "julia", "bridge.jl"),
        prefix: "JULIAREPL",
        comment: "#",
        // The exact argv the live JuliaReplSession spawns (src/repl/julia-session.ts).
        spawnTail: ["--startup-file=no", "--history-file=no", "--color=no", "-q"],
    },
    {
        name: "SBCL",
        language: "lisp",
        make: () => new SbclBackend(),
        bridge: join(SRC_DIR, "sbcl", "bridge.lisp"),
        prefix: "LISPREPL",
        comment: ";;",
        spawnTail: ["--noinform", "--disable-ldb", "--script"],
    },
];
describe.each(PROTOCOL_OWNING)("RF-SEAM-02: $name interface backend", ({ language, make, bridge, spawnTail }) => {
    it("RF-SEAM-02: the backend declares its real language and protocol ownership", () => {
        const backend = make();
        expect(backend.language).toBe(language);
        // Capability, not language sniffing, is what callers branch on (§3.3).
        expect(backend.ownsProtocol).toBe(true);
        expect(isHostInjected(backend)).toBe(false);
    });
    it("RF-SEAM-02: no fake host-injected method is present (no empty-string stub)", () => {
        const backend = make();
        // §3.1 rejected option B precisely because these five presuppose that the
        // host injects code — a bridge that owns its state cannot honour them.
        for (const absent of ["preamble", "restoreSnippet", "dumpSnippet", "buildHostCallTurnChunk", "buildHostResumeChunk", "buildGlobalsChunk", "catalogSnippet"]) {
            expect(absent in backend, `${absent} must not be faked`).toBe(false);
        }
    });
    it("RF-SEAM-02: buildTurnChunk emits the ONE-frame wire form the bridge reads", () => {
        const backend = make();
        const nonce = "0123456789abcdef";
        const code = 'value("λ→日本")';
        const chunk = backend.buildTurnChunk(code, nonce);
        // Byte-identical to JuliaReplSession/SbclReplSession: `<nonce> b64:<base64 utf8>`.
        expect(chunk).toBe(`${nonce} b64:${Buffer.from(code, "utf8").toString("base64")}`);
        // A turn is ONE physical line: base64 is what makes that possible, so an
        // embedded newline must not survive into the frame.
        expect(chunk).not.toContain("\n");
    });
    it("RF-SEAM-02: an empty turn still produces a well-formed frame (no bare nonce)", () => {
        const backend = make();
        expect(backend.buildTurnChunk("", "ff")).toBe("ff b64:");
    });
    it("RF-SEAM-02: snapshotFileName is the canonical cross-REPL file, not a per-language one", () => {
        // RF-93: the shared canonical map is agent_state.json; a per-language name
        // would silently break Julia<->Lua<->SBCL state sharing.
        expect(make().snapshotFileName()).toBe("agent_state.json");
    });
    it("RF-SEAM-02: spawnArgs reproduces the session argv ending at the real bridge file", () => {
        const args = make().spawnArgs();
        expect(existsSync(bridge), `bridge must exist at ${bridge}`).toBe(true);
        for (const flag of spawnTail)
            expect(args).toContain(flag);
        expect(args[args.length - 1]).toBe(bridge);
        // The Julia project flag points at the bridge's own directory (Project.toml).
        if (args.some((a) => a.startsWith("--project="))) {
            expect(args).toContain(`--project=${dirname(bridge)}`);
        }
    });
    it("RF-SEAM-02: helpersLoadChunk reports the bridge-owned load instead of injecting a second copy", () => {
        const chunk = make().helpersLoadChunk("(ignored source)");
        expect(chunk.split("\n")).toHaveLength(1);
        // A second definition pass would duplicate helper symbols in the bridge.
        expect(chunk).not.toContain("function ");
        expect(chunk).not.toContain("(defun ");
        expect(chunk).toMatch(/bridge/i);
    });
    it("RF-SEAM-02: envLine keeps the `polyrepl=` key and names the runtime, not the host", () => {
        const line = make().envLine({ version: "1.10.4", bin: "julia", polyrepl: "0.30.0" });
        expect(line).toContain("polyrepl=0.30.0");
        expect(line).toContain("rep=julia");
        expect(line).toContain("=1.10.4");
    });
    it("RF-SEAM-02: discover rejects a missing interpreter with an actionable, language-named error", async () => {
        await expect(make().discover({ overrideBin: join(tmpdir(), "polyrepl-absent-interpreter") }))
            .rejects.toThrow(new RegExp(language === "julia" ? "julia" : "sbcl", "i"));
    });
});
describe("RF-SEAM-02: discovery reuses the dormant discovery modules", () => {
    it("RF-SEAM-02: Julia discovery parses the version banner and returns the resolved path", async () => {
        const { dir, bin } = writeBannerBin("julia version 1.10.4");
        created.push(dir);
        const found = await new JuliaBackend().discover({ overrideBin: bin });
        expect(found).toEqual({ bin, version: "1.10.4" });
    });
    it("RF-SEAM-02: the POLYREPL_JULIA override wins over the PATH name", async () => {
        const { dir, bin } = writeBannerBin("julia version 1.11.0");
        created.push(dir);
        const saved = process.env.POLYREPL_JULIA;
        process.env.POLYREPL_JULIA = bin;
        try {
            const found = await new JuliaBackend().discover();
            expect(found.bin).toBe(bin);
            expect(found.version).toBe("1.11.0");
        }
        finally {
            if (saved === undefined)
                delete process.env.POLYREPL_JULIA;
            else
                process.env.POLYREPL_JULIA = saved;
        }
    });
});
describe("RF-SEAM-03: host-injected capability is declared, optional and guarded", () => {
    it("RF-SEAM-03: the four existing backends still satisfy the host-injected surface", () => {
        // Unchanged contract: this extraction must not weaken the seam that the
        // Lua/Python/JS/shell pipelines already rely on.
        for (const backend of [new LuaBackend(), new PythonBackend(), new JsBackend()]) {
            expect(isHostInjected(backend)).toBe(true);
            expect(requireHostInjected(backend)).toBe(backend);
            // A host-injecting backend does not own the protocol.
            expect(backend.ownsProtocol ?? false).toBe(false);
        }
    });
    it("RF-SEAM-03: requireHostInjected names the missing capability and the language", () => {
        let caught;
        try {
            requireHostInjected(new JuliaBackend());
        }
        catch (error) {
            caught = error;
        }
        expect(caught).toBeInstanceOf(Error);
        const message = String(caught.message);
        expect(message).toMatch(/julia/);
        expect(message).toMatch(/owns its wire protocol/);
    });
    it("RF-SEAM-03: ReplSession refuses a protocol-owning backend at construction", () => {
        // The failure mode guarded here: ReplSession would push a Lua preamble into
        // Julia and then wait forever for a sentinel that the bridge never emits.
        expect(() => new ReplSession("/tmp/polyrepl-seam-guard", new SbclBackend()))
            .toThrow(/owns its wire protocol/);
    });
    it("RF-SEAM-03: a host-injected backend is still accepted by ReplSession", () => {
        const backend = new LuaBackend();
        expect(new ReplSession("/tmp/polyrepl-seam-accept", backend).backend).toBe(backend);
    });
});
