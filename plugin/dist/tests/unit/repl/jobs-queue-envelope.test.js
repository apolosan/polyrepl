// tests/unit/repl/jobs-queue-envelope.test.ts
// RF-3275..RF-3279, RNF-3271 — [QUEUE] envelope section on EVERY turn.
//
// The envelope gains a [QUEUE] section rendered between [STATE] and [INPUT].
// It is present on every turn while async mode is on (callers pass `queue`, even empty),
// and absent when `queue` is undefined (async off: legacy envelopes stay byte-identical).
// i18n: en-US and pt-BR via t("queue.*").
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rmrf } from "../../helpers/tmpdir.js";
import { buildEnvelope } from "../../../src/repl/envelope.js";
import { rememberLocale } from "../../../src/i18n/index.js";
let root = "";
let originalCwd = "";
// The envelope resolves its locale from the process cwd, so each case runs inside its tmp root
// (the previous `rememberLocale(root, locale)` had the arguments swapped and wrote ./pt-br/.agent).
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-queue-env-"));
    originalCwd = process.cwd();
    process.chdir(root);
    rememberLocale("en-us", root);
});
afterEach(() => {
    process.chdir(originalCwd);
    rmrf(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
});
function baseInput(over = {}) {
    return {
        env: { lua: "Lua 5.5.1", rep: root, polyrepl: "0.29.3" },
        stateKeys: ["AGENT_STATE"],
        agentVersion: 1,
        input: "print(1)",
        output: "1",
        helpers: undefined,
        mcp: undefined,
        reflection: undefined,
        strictFollowReflection: false,
        context: undefined,
        learning: undefined,
        ...over,
    };
}
function hasQueueSection(env) {
    return env.includes("## [QUEUE]") || env.includes("## [FILA]");
}
function queueBody(env) {
    const lines = env.split("\n");
    let inQueue = false;
    const out = [];
    for (const line of lines) {
        if (line.startsWith("## [QUEUE]") || line.startsWith("## [FILA]")) {
            inQueue = true;
            continue;
        }
        if (inQueue && line.startsWith("## ["))
            break;
        if (inQueue)
            out.push(line);
    }
    return out.join("\n").trim();
}
describe("RF-3275: [QUEUE] section is present on every async-mode envelope", () => {
    it("RF-3275: empty queue renders 'running: none  test: none'", () => {
        const env = buildEnvelope(baseInput({ queue: {} }));
        expect(hasQueueSection(env)).toBe(true);
        expect(queueBody(env)).toContain("running: none");
        expect(queueBody(env)).toContain("test: none");
    });
    it("RF-3275: running jobs are listed by id", () => {
        const env = buildEnvelope(baseInput({ queue: { running: ["J1", "J2"], test: null } }));
        expect(hasQueueSection(env)).toBe(true);
        expect(queueBody(env)).toContain("running: J1, J2");
        expect(queueBody(env)).toContain("test: none");
    });
    it("RF-3275: a test job is shown as 'test: J2'", () => {
        const env = buildEnvelope(baseInput({ queue: { running: ["J1", "J2"], test: "J2" } }));
        expect(queueBody(env)).toContain("running: J1, J2");
        expect(queueBody(env)).toContain("test: J2");
    });
    it("RF-3275: completed but unacked jobs are shown with status", () => {
        const env = buildEnvelope(baseInput({ queue: { running: [], completed: [{ id: "J1", status: "done" }, { id: "J2", status: "failed" }], test: null } }));
        expect(queueBody(env)).toContain("completed: J1(done)");
        expect(queueBody(env)).toContain("completed: J2(failed)");
    });
});
describe("RF-3276: [QUEUE] section order is between [STATE] and [INPUT]", () => {
    it("RF-3276: section order is ENV MCP HELPERS SITUATION LEARNING STATE QUEUE INPUT ...", () => {
        const env = buildEnvelope(baseInput({ queue: {} }));
        expect(env).toContain("## [QUEUE]");
        const stateIdx = env.indexOf("## [STATE]");
        const queueIdx = env.indexOf("## [QUEUE]");
        const inputIdx = env.indexOf("## [INPUT]");
        expect(stateIdx).toBeLessThan(queueIdx);
        expect(queueIdx).toBeLessThan(inputIdx);
    });
});
describe("RF-3277: i18n — pt-BR labels and body", () => {
    it("RF-3277: pt-BR renders 'FILA' and translated body", () => {
        rememberLocale("pt-br", root);
        const env = buildEnvelope(baseInput({ queue: { running: ["J1"], test: null } }));
        expect(env).toContain("## [FILA]");
        expect(queueBody(env)).toContain("em execução: J1");
        expect(queueBody(env)).toContain("teste: nenhum");
    });
    it("RF-3277: locale switch does not require process restart", () => {
        rememberLocale("en-us", root);
        const en = buildEnvelope(baseInput({ queue: { running: ["J1"], test: null } }));
        expect(en).toContain("## [QUEUE]");
        expect(queueBody(en)).toContain("running: J1");
        rememberLocale("pt-br", root);
        const pt = buildEnvelope(baseInput({ queue: { running: ["J1"], test: null } }));
        expect(pt).toContain("## [FILA]");
        expect(queueBody(pt)).toContain("em execução: J1");
    });
});
describe("RF-3278: completed jobs persist in [QUEUE] until acked", () => {
    it("RF-3278: a done job stays in completed until ack is called", () => {
        const env = buildEnvelope(baseInput({ queue: { running: [], completed: [{ id: "J1", status: "done", acked: false }], test: null } }));
        expect(queueBody(env)).toContain("completed: J1(done)");
    });
    it("RF-3278: an acked job is removed from completed", () => {
        const env = buildEnvelope(baseInput({ queue: { running: [], completed: [{ id: "J1", status: "done", acked: true }], test: null } }));
        expect(queueBody(env)).not.toContain("J1");
        expect(queueBody(env)).toContain("completed: none");
    });
    it("RF-3278: failed jobs also persist until acked", () => {
        const env = buildEnvelope(baseInput({ queue: { running: [], completed: [{ id: "J1", status: "failed", acked: false }, { id: "J2", status: "killed", acked: false }], test: null } }));
        expect(queueBody(env)).toContain("completed: J1(failed)");
        expect(queueBody(env)).toContain("completed: J2(killed)");
    });
});
describe("RF-3279: the queue object is optional; absent means async off", () => {
    it("RF-3279: missing queue omits [QUEUE] and leaves STATE adjacent to INPUT", () => {
        const input = baseInput();
        delete input.queue;
        const env = buildEnvelope(input);
        expect(hasQueueSection(env)).toBe(false);
        expect(env.slice(env.indexOf("## [STATE]") + 1, env.indexOf("## [INPUT]"))).not.toContain("## [");
        expect(env).toBe(buildEnvelope({ ...input, queue: undefined }));
    });
    it("RF-3279: queue with only running array works", () => {
        const env = buildEnvelope(baseInput({ queue: { running: ["J1"] } }));
        expect(queueBody(env)).toContain("running: J1");
        expect(queueBody(env)).toContain("test: none");
    });
});
describe("RNF-3271: queue section is bounded and fast", () => {
    it("RNF-3271: 50 running jobs render in <5 ms", () => {
        const running = Array.from({ length: 50 }, (_, i) => `J${i + 1}`);
        const start = performance.now();
        buildEnvelope(baseInput({ queue: { running, test: null } }));
        expect(performance.now() - start).toBeLessThan(5);
    });
    it("RNF-3271: completed list is capped at 20 in the display", () => {
        const completed = Array.from({ length: 30 }, (_, i) => ({ id: `J${i + 1}`, status: "done", acked: false }));
        const env = buildEnvelope(baseInput({ queue: { running: [], completed, test: null } }));
        const body = queueBody(env);
        const lines = body.split("\n").filter(l => l.startsWith("completed:")).length;
        expect(lines).toBeLessThanOrEqual(20);
    });
});
