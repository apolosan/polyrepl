// RF-CC-PISUB-01..07: under Claude Code, the narratives use THE SAME model pi uses when pi is
// installed and configured (pi's ModelRegistry + the user's default provider/model + pi's own
// credentials), so [REFLECTION]/[CONTEXT]/[SITUATION]/[GOAL] are produced identically in both
// hosts. Otherwise the chain falls back to ANTHROPIC_API_KEY, then `claude -p`.
// The pi package is an EXTERNAL dependency here: it is injected; the resolution and selection
// logic under test is real.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { piModuleCandidates, resolvePiSubLlm } from "../../../src/claude/llm-registry.js";
import { rmrf } from "../../helpers/tmpdir.js";
let home;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), "cc-pisub-")); });
afterEach(() => rmrf(home));
function fakePi(opts = {}) {
    const model = { id: opts.model ?? "m-1", provider: opts.provider ?? "prov" };
    return {
        ModelRuntime: { create: async () => { if (opts.throwOnCreate)
                throw new Error("no auth store"); return { rt: true }; } },
        ModelRegistry: class {
            runtime;
            constructor(runtime) {
                this.runtime = runtime;
            }
            find(p, m) { return opts.found === false ? undefined : p === model.provider && m === model.id ? model : undefined; }
            hasConfiguredAuth() { return opts.auth !== false; }
            complete = async () => ({ role: "assistant", content: [{ type: "text", text: "ok" }], stopReason: "stop" });
        },
        SettingsManager: { create: () => ({ getDefaultProvider: () => opts.provider ?? "prov", getDefaultModel: () => opts.model ?? "m-1" }) },
    };
}
describe("RF-CC-PISUB: pi's own model drives the narratives under Claude Code", () => {
    it("RF-CC-PISUB-01: with pi installed and configured, the registry and the default model come from pi", async () => {
        const r = await resolvePiSubLlm({ env: {}, cwd: home, importModule: async () => fakePi() });
        expect(r?.source).toBe("pi");
        expect(r.model.id).toBe("m-1");
        expect(typeof r.registry.complete).toBe("function");
    });
    it.each([
        ["no default model configured", { model: "" }],
        ["default model not in the registry", { found: false }],
        ["model without configured credentials", { auth: false }],
        ["pi runtime cannot start", { throwOnCreate: true }],
    ])("RF-CC-PISUB-02: falls back (null) when %s", async (_l, o) => {
        expect(await resolvePiSubLlm({ env: {}, cwd: home, importModule: async () => fakePi(o) })).toBeNull();
    });
    it("RF-CC-PISUB-03: pi not installed anywhere -> null (never throws)", async () => {
        expect(await resolvePiSubLlm({ env: { HOME: home }, cwd: home, importModule: async () => { throw new Error("Cannot find module"); } })).toBeNull();
    });
    it.each(["api", "claude-cli"])("RF-CC-PISUB-04: POLYREPL_SUBLLM_PROVIDER=%s skips pi entirely", async (mode) => {
        let imported = false;
        const r = await resolvePiSubLlm({ env: { POLYREPL_SUBLLM_PROVIDER: mode }, cwd: home, importModule: async () => { imported = true; return fakePi(); } });
        expect(r).toBeNull();
        expect(imported).toBe(false);
    });
    it("RF-CC-PISUB-05: inside a sub-LLM child nothing is resolved", async () => {
        expect(await resolvePiSubLlm({ env: { POLYREPL_SUBLLM: "1" }, cwd: home, importModule: async () => fakePi() })).toBeNull();
    });
    it("RF-CC-PISUB-06: module candidates: explicit override, bare specifier, then pi's managed install (current version)", () => {
        const rel = path.join(home, ".pi", "agent", "install");
        fs.mkdirSync(path.join(rel, "releases", "1.7.0", "node_modules", "@earendil-works", "pi-coding-agent", "dist"), { recursive: true });
        fs.writeFileSync(path.join(rel, "current-version"), "1.7.0\n");
        const c = piModuleCandidates({ POLYREPL_PI_MODULE: "/x/pi/index.js" }, home);
        expect(c[0]).toBe("/x/pi/index.js");
        expect(c[1]).toBe("@earendil-works/pi-coding-agent");
        expect(c[2]).toBe(path.join(rel, "releases", "1.7.0", "node_modules", "@earendil-works", "pi-coding-agent", "dist", "index.js"));
    });
    it("RF-CC-PISUB-07: PI_CODING_AGENT_DIR relocates the managed install lookup; a missing install adds no candidate", () => {
        const agent = path.join(home, "custom-agent");
        fs.mkdirSync(path.join(agent, "install"), { recursive: true });
        fs.writeFileSync(path.join(agent, "install", "current-version"), "2.0.0");
        expect(piModuleCandidates({ PI_CODING_AGENT_DIR: agent }, home)[1]).toContain(path.join("releases", "2.0.0"));
        expect(piModuleCandidates({}, path.join(home, "nobody"))).toEqual(["@earendil-works/pi-coding-agent"]);
    });
});
