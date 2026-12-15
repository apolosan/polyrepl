// RF-LEARN-WARM-02: the per-turn learner calls are served by the warm channel instead of two
// `execFileSync` cold starts (`jsrepl.ts:307` + `jsrepl.ts:377`).
//
// Compatibility contract locked here (Restriction 15 — the legacy invoker tests must keep passing):
//   * `runRecommendCli` / `runRecordTurnCli` stay SYNCHRONOUS and return the parsed object whenever a
//     sync executor is injected (`opts.execute`, the documented DI seam);
//   * the production path (no `execute`) returns a Promise that the tool awaits;
//   * every channel failure degrades to the sync CLI path (never throws, `onError` reports both);
//   * RF-2004 rule: an absent score still rejects the pair BEFORE any work.
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runRecommendCli, runRecordTurnCli, } from "../../src/repl/learning-v3.js";
function root() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-turn-channel-"));
}
function setup(options) {
    const recorded = { requests: [], executeCalls: [], failures: [] };
    return recorded;
}
function recorder(recorded, outcome, stdout = '{"ok":true}\n') {
    return (command, argv) => {
        recorded.executeCalls.push({ command, argv });
        if (outcome === "throw")
            throw new Error("spawn python3 ENOENT");
        return stdout;
    };
}
function fakeChannel(recorded, outcome) {
    return {
        async request(request) {
            recorded.requests.push(request);
            if (outcome === "fail")
                return { ok: false, reason: "worker unavailable" };
            return { ok: true, result: { ok: true, mode: request.op, via: "channel" } };
        },
    };
}
describe("RF-LEARN-WARM-02: recommend through the warm channel", () => {
    it("RF-LEARN-WARM-02.1: sends one recommend request and never spawns the CLI", async () => {
        const recorded = setup({});
        const projectRoot = root();
        try {
            const result = await runRecommendCli(projectRoot, "env body", 3, {
                env: {},
                channel: fakeChannel(recorded, "ok"),
                execute: recorder(recorded, "ok"),
            });
            expect(recorded.requests).toEqual([
                { op: "recommend", projectRoot, envText: "env body", topK: 3 },
            ]);
            expect(recorded.executeCalls).toEqual([]);
            expect(result).toEqual({ ok: true, mode: "recommend", via: "channel" });
        }
        finally {
            fs.rmSync(projectRoot, { recursive: true, force: true });
        }
    });
    it("RF-LEARN-WARM-02.2: a channel failure degrades to the sync CLI and reports the transport reason", async () => {
        const recorded = setup({});
        const projectRoot = root();
        try {
            const result = await runRecommendCli(projectRoot, "env body", 4, {
                env: {},
                channel: fakeChannel(recorded, "fail"),
                execute: recorder(recorded, "ok", '{"ok":true,"mode":"recommend","via":"cli"}\n'),
                onError: (info) => recorded.failures.push(info),
            });
            expect(recorded.executeCalls).toHaveLength(1);
            expect(recorded.executeCalls[0].argv).toEqual([
                "-m", "learning.recommend", "--project-root", projectRoot,
                "--env-text", "env body", "--top-k", "4",
            ]);
            expect(result).toEqual({ ok: true, mode: "recommend", via: "cli" });
            expect(recorded.failures[0]).toMatchObject({ mode: "recommend" });
            expect(recorded.failures[0].reason).toContain("worker unavailable");
        }
        finally {
            fs.rmSync(projectRoot, { recursive: true, force: true });
        }
    });
    it("RF-LEARN-WARM-02.3: channel and CLI both failing returns undefined and never throws", async () => {
        const recorded = setup({});
        const projectRoot = root();
        try {
            const result = await runRecommendCli(projectRoot, "env", undefined, {
                env: {},
                channel: fakeChannel(recorded, "fail"),
                execute: recorder(recorded, "throw"),
                onError: (info) => recorded.failures.push(info),
            });
            expect(result).toBeUndefined();
            expect(recorded.failures).toHaveLength(2);
            expect(recorded.failures.map((f) => f.reason).join("\n")).toMatch(/worker unavailable[\s\S]*ENOENT/);
        }
        finally {
            fs.rmSync(projectRoot, { recursive: true, force: true });
        }
    });
    it("RF-LEARN-WARM-02.4: record-turn goes through the channel with the score payload and no subprocess", async () => {
        const recorded = setup({});
        const projectRoot = root();
        try {
            await runRecordTurnCli(projectRoot, "env body", "action body", 7, "turn-42", {
                env: {},
                channel: fakeChannel(recorded, "ok"),
                execute: recorder(recorded, "ok"),
            });
            expect(recorded.requests).toEqual([
                {
                    op: "record-turn",
                    projectRoot,
                    envText: "env body",
                    actionText: "action body",
                    score: 7,
                    turn: "turn-42",
                },
            ]);
            expect(recorded.executeCalls).toEqual([]);
        }
        finally {
            fs.rmSync(projectRoot, { recursive: true, force: true });
        }
    });
});
describe("RF-LEARN-WARM-02: legacy invoker contract preserved (Restriction 15)", () => {
    it("RF-LEARN-WARM-02.5: an injected sync executor still returns a plain object, not a Promise", () => {
        const recorded = setup({});
        const projectRoot = root();
        try {
            const result = runRecommendCli(projectRoot, "t", undefined, {
                env: {},
                execute: recorder(recorded, "ok", '{"ok":true,"mode":"recommend"}\n'),
            });
            expect(result).not.toBeInstanceOf(Promise);
            expect(result).toEqual({ ok: true, mode: "recommend" });
            expect(recorded.executeCalls).toHaveLength(1);
        }
        finally {
            fs.rmSync(projectRoot, { recursive: true, force: true });
        }
    });
    it("RF-LEARN-WARM-02.6: an absent score rejects the pair before any work", () => {
        const recorded = setup({});
        const projectRoot = root();
        try {
            const result = runRecordTurnCli(projectRoot, "env", "act", undefined, undefined, {
                env: {},
                channel: fakeChannel(recorded, "ok"),
                execute: recorder(recorded, "ok"),
            });
            expect(result).toBeUndefined();
            expect(recorded.requests).toEqual([]);
            expect(recorded.executeCalls).toEqual([]);
        }
        finally {
            fs.rmSync(projectRoot, { recursive: true, force: true });
        }
    });
});
