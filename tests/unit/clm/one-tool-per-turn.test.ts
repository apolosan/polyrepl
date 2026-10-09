// tests/unit/clm/one-tool-per-turn.test.ts
// RF-CLM-037: one tool per turn (compatible with polyrepl).
import { beforeEach, describe, expect, it } from "vitest";
import {
  recordToolCall,
  getToolCount,
  isOnlyTool,
  getFirstTool,
  clearTurn,
  _resetForTests,
} from "../../../src/clm/one-tool-per-turn.js";

describe("one-tool-per-turn (RF-CLM-037)", () => {
  beforeEach(() => _resetForTests());

  it("RF-CLM-037: getToolCount starts at 0 for a new turn", () => {
    expect(getToolCount("turn-1")).toBe(0);
  });

  it("RF-CLM-037: recordToolCall increments the per-turn count", () => {
    recordToolCall("turn-1", "read");
    recordToolCall("turn-1", "edit");
    expect(getToolCount("turn-1")).toBe(2);
  });

  it("RF-CLM-037: isOnlyTool returns true for the first call", () => {
    expect(isOnlyTool("turn-1", "read")).toBe(true);
    recordToolCall("turn-1", "read");
    expect(isOnlyTool("turn-1", "read")).toBe(false);
  });

  it("RF-CLM-037: getFirstTool returns the first tool name", () => {
    recordToolCall("turn-1", "read");
    recordToolCall("turn-1", "edit");
    expect(getFirstTool("turn-1")).toBe("read");
  });

  it("RF-CLM-037: clearTurn resets the per-turn state", () => {
    recordToolCall("turn-1", "read");
    recordToolCall("turn-1", "edit");
    clearTurn("turn-1");
    expect(getToolCount("turn-1")).toBe(0);
  });

  it("RF-CLM-037: separate turns are tracked independently", () => {
    recordToolCall("turn-1", "read");
    recordToolCall("turn-2", "edit");
    expect(getToolCount("turn-1")).toBe(1);
    expect(getToolCount("turn-2")).toBe(1);
  });
});
