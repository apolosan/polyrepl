// tests/unit/learner-recommend-resolve-thunk.test.ts
//
// RF-NARR-RES-05 / RF-NARR-LAT-01: the background recommend resolves the learner
// interpreter OFF the turn's awaited path. `runLearnerPipeline` must never await
// the resolution, and an aborted job must never spawn a worker (the ENOTEMPTY
// regression: an in-flight uv probe child writing into the tmp root at teardown).
//
// The thunk branch (`input.learnerPython` unset and no fresh situation) previously
// built its resolver internally (`learnerCliOptionsFor` probe chain) with no
// injection point, so it had ZERO coverage. `input.resolvePython` is the DI seam
// added to `LearnerPipelineInput` to close that gap.
//
// Every case triggers the thunk: learning ON, no env body, no rolling context
// (readContext null) => situationSection = SITUATION_EMPTY_ENV_NOTICE (defined),
// freshSituation undefined => resolvePython thunk taken. Reflection is OFF for
// determinism (no sub-LLM, no awaited pole).
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import { runLearnerPipeline, resetLearnerPipelineForTests, } from "../../src/repl/learner-pipeline.js";
import { rememberLearningActive } from "../../src/repl/learning-flag.js";
import { rememberReflectionActive } from "../../src/repl/reflection-flag.js";
import { SITUATION_EMPTY_ENV_NOTICE } from "../../src/repl/situation.js";
import { makeClock, makeTimers, tmpRoot, flush } from "../unit/narrative-harness.js";
function baseInput(tmp, clock, timers, overrides = {}) {
    return {
        projectRoot: tmp,
        language: "lua",
        code: "print('hi')",
        ok: true,
        durationMs: 5,
        rawOutput: "hi\n",
        stateKeys: [],
        dumpOk: true,
        ctx: {},
        now: () => clock.t,
        setTimeoutFn: timers.setTimeoutFn,
        clearTimeoutFn: timers.clearTimeoutFn,
        turnEntryMs: clock.t,
        narrativeTotalMs: 12_000,
        readContext: async () => null,
        writeContext: async () => { },
        ...overrides,
    };
}
/** A recommend channel that records each request and answers at once (a run that completed). */
function recordingChannel() {
    const requests = [];
    const channel = {
        request: (request) => {
            requests.push(request);
            return Promise.resolve({ ok: true, result: {} });
        },
    };
    return { channel, requests };
}
describe("RF-NARR-RES-05: resolve-python thunk branch", () => {
    it("case 1: a resolver that never settles — the turn still resolves promptly; the job stays at resolution (no spawn)", async () => {
        const { clock } = makeClock(0);
        const timers = makeTimers();
        const tmp = tmpRoot("narr-thunk-never-");
        try {
            rememberLearningActive(true, tmp);
            rememberReflectionActive(false, tmp);
            resetLearnerPipelineForTests();
            let resolveCalls = 0;
            const never = new Promise(() => { });
            const resolver = async (_sig) => {
                resolveCalls += 1;
                return never;
            };
            const { channel, requests } = recordingChannel();
            const result = await runLearnerPipeline(baseInput(tmp, clock, timers, { resolvePython: resolver, recommendChannel: channel }));
            await flush();
            // The turn returned without awaiting resolution.
            expect(result.situationSection).toBe(SITUATION_EMPTY_ENV_NOTICE);
            expect(result.learningSections.recommendedActions).toBeUndefined();
            // Resolver was invoked (thunk taken), but no worker was spawned.
            expect(resolveCalls).toBe(1);
            expect(requests).toHaveLength(0);
        }
        finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }, 15_000);
    it("case 2: a resolver that settles — resolvePython called once, job runs exactly once", async () => {
        const { clock } = makeClock(0);
        const timers = makeTimers();
        const tmp = tmpRoot("narr-thunk-settle-");
        try {
            rememberLearningActive(true, tmp);
            rememberReflectionActive(false, tmp);
            resetLearnerPipelineForTests();
            let resolveCalls = 0;
            const resolved = { pythonBin: "/resolved/python", argvPrefix: ["--no-project"] };
            const resolver = async (_sig) => {
                resolveCalls += 1;
                return resolved;
            };
            const { channel, requests } = recordingChannel();
            const result = await runLearnerPipeline(baseInput(tmp, clock, timers, { resolvePython: resolver, recommendChannel: channel }));
            await flush();
            expect(result.situationSection).toBe(SITUATION_EMPTY_ENV_NOTICE);
            // Resolver invoked once; job ran once with the resolved interpreter on the lane.
            expect(resolveCalls).toBe(1);
            expect(requests).toHaveLength(1);
            expect(requests[0]).toMatchObject({ op: "recommend", projectRoot: tmp, envText: SITUATION_EMPTY_ENV_NOTICE });
        }
        finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }, 15_000);
    it("case 3: abort before resolution settles — no spawn, resolver not called, turn returns", async () => {
        const { clock } = makeClock(0);
        const timers = makeTimers();
        const tmp = tmpRoot("narr-thunk-abort-");
        try {
            rememberLearningActive(true, tmp);
            rememberReflectionActive(false, tmp);
            resetLearnerPipelineForTests();
            const controller = new AbortController();
            controller.abort(); // pre-aborted: the job must never even start resolution.
            let resolveCalls = 0;
            const resolver = async (_sig) => {
                resolveCalls += 1;
                return { pythonBin: "/should-not-spawn" };
            };
            const { channel, requests } = recordingChannel();
            const result = await runLearnerPipeline(baseInput(tmp, clock, timers, { signal: controller.signal, resolvePython: resolver, recommendChannel: channel }));
            await flush();
            expect(result.situationSection).toBe(SITUATION_EMPTY_ENV_NOTICE);
            expect(resolveCalls).toBe(0);
            expect(requests).toHaveLength(0);
        }
        finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }, 15_000);
    it("case 4: input.learnerPython supplied — resolver never called (short-circuit), job runs once", async () => {
        const { clock } = makeClock(0);
        const timers = makeTimers();
        const tmp = tmpRoot("narr-thunk-explicit-");
        try {
            rememberLearningActive(true, tmp);
            rememberReflectionActive(false, tmp);
            resetLearnerPipelineForTests();
            let resolveCalls = 0;
            const resolver = async (_sig) => {
                resolveCalls += 1;
                return { pythonBin: "/must-not-be-used" };
            };
            const { channel, requests } = recordingChannel();
            const result = await runLearnerPipeline(baseInput(tmp, clock, timers, {
                learnerPython: { pythonBin: "/explicit/python", argvPrefix: ["--flag"] },
                resolvePython: resolver,
                recommendChannel: channel,
            }));
            await flush();
            expect(result.situationSection).toBe(SITUATION_EMPTY_ENV_NOTICE);
            // Short-circuit: the injected resolver is never consulted.
            expect(resolveCalls).toBe(0);
            expect(requests).toHaveLength(1);
            expect(result.learnerPython).toMatchObject({ pythonBin: "/explicit/python", argvPrefix: ["--flag"] });
        }
        finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }, 15_000);
});
