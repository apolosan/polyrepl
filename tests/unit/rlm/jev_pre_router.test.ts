// tests/unit/rlm/jev_pre_router.test.ts — TDD battery for jev_pre_router.

import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { jevPreRouter } from "../../../src/rlm/jev_pre_router.js";
import type { Subtask } from "../../../src/repl/subtasks.js";

describe("jev_pre_router (Plan Passo 1.1)", () => {
  let savedEnv: Record<string, string | undefined>;

  beforeEach(() => {
    savedEnv = {
      POLYREPL_JEV_FANOUT: process.env.POLYREPL_JEV_FANOUT,
      TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY,
    };
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  const mkSubtask = (id: string, intent: string) =>
    ({ id, intent, type: "x", title: id, kind: "branch", mode: "parallel" } as unknown as Subtask);
  const idOf = (s: Subtask) => (s as unknown as { id: string }).id;

  describe("T1: opt-in flag off", () => {
    it("returns first topN without calling kernel", async () => {
      delete process.env.POLYREPL_JEV_FANOUT;
      const execute = vi.fn();
      const result = await jevPreRouter(
        [mkSubtask("a", "alpha"), mkSubtask("b", "beta"), mkSubtask("c", "gamma")],
        2,
        { kernel: { execute } },
      );
      expect(result.map(idOf)).toEqual(["a", "b"]);
      expect(execute).not.toHaveBeenCalled();
    });
  });

  describe("T2: opt-in flag on", () => {
    it("calls kernel with Python snippet and parses JSON result", async () => {
      process.env.POLYREPL_JEV_FANOUT = "1";
      process.env.TYPESAFE_API_KEY = "apik_fake";
      // The kernel ranking protocol is INDEX-based (see src/rlm/jev_pre_router.ts):
      // JSON cannot preserve object identity, so positions are returned instead.
      const execute = vi.fn().mockResolvedValue(JSON.stringify([1, 0]));
      const result = await jevPreRouter(
        [mkSubtask("a", "alpha"), mkSubtask("b", "beta"), mkSubtask("c", "gamma")],
        2,
        { kernel: { execute } },
      );
      expect(execute).toHaveBeenCalledTimes(1);
      const calledWith = execute.mock.calls[0]?.[0] as string;
      expect(calledWith).toContain("from helpers import jev_ranker");
      expect(calledWith).toContain("top_n = 2");
      expect(result.map(idOf)).toEqual(["b", "a"]);
    });

    it("falls back to first-N when kernel returns garbage", async () => {
      process.env.POLYREPL_JEV_FANOUT = "1";
      process.env.TYPESAFE_API_KEY = "apik_fake";
      const execute = vi.fn().mockResolvedValue("not-json{garbage");
      const cs = [mkSubtask("a", "alpha"), mkSubtask("b", "beta"), mkSubtask("c", "gamma")];
      const result = await jevPreRouter(cs, 2, { kernel: { execute } });
      expect(result.map(idOf)).toEqual(["a", "b"]);
    });
  });

  describe("T2b: the kernel itself fails", () => {
    it("degrades to the first-N candidates instead of propagating", async () => {
      process.env.POLYREPL_JEV_FANOUT = "1";
      process.env.TYPESAFE_API_KEY = "apik_fake";
      const execute = vi.fn().mockRejectedValue(new Error("JevUnavailable: connection refused"));
      const candidates = [mkSubtask("a", "alpha"), mkSubtask("b", "beta"), mkSubtask("c", "gamma")];

      const result = await jevPreRouter(candidates, 2, { kernel: { execute } });

      expect(result.map(idOf)).toEqual(["a", "b"]);
    });
  });

  describe("T3: edge cases", () => {
    it("returns all candidates when fewer than topN", async () => {
      process.env.POLYREPL_JEV_FANOUT = "1";
      const execute = vi.fn();
      const result = await jevPreRouter(
        [mkSubtask("a", "alpha"), mkSubtask("b", "beta")],
        5,
        { kernel: { execute } },
      );
      expect(result.map(idOf)).toEqual(["a", "b"]);
      expect(execute).not.toHaveBeenCalled();
    });

    it("without API key, falls back to first-N", async () => {
      process.env.POLYREPL_JEV_FANOUT = "1";
      delete process.env.TYPESAFE_API_KEY;
      const execute = vi.fn();
      const cs = [mkSubtask("a", "alpha"), mkSubtask("b", "beta"), mkSubtask("c", "gamma")];
      const result = await jevPreRouter(cs, 2, { kernel: { execute } });
      expect(result.map(idOf)).toEqual(["a", "b"]);
      expect(execute).not.toHaveBeenCalled();
    });
  });
});
