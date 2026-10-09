// tests/unit/clm/user-message-guard.test.ts
// RF-CLM-030: protect user messages always (block redaction).
import { describe, expect, it } from "vitest";
import {
  isUserMessageProtected,
  protectUserMessages,
  canEditBlock,
  countUserBlocks,
  type BlockLike,
} from "../../../src/clm/user-message-guard.js";

function mk(role: string, id: string): BlockLike {
  return { id, role, protected: false };
}

describe("user-message-guard (RF-CLM-030)", () => {
  it("RF-CLM-030: isUserMessageProtected returns true for role=user", () => {
    expect(isUserMessageProtected(mk("user", "b-0"))).toBe(true);
  });

  it("RF-CLM-030: isUserMessageProtected returns false for role=assistant", () => {
    expect(isUserMessageProtected(mk("assistant", "b-1"))).toBe(false);
  });

  it("RF-CLM-030: isUserMessageProtected returns false for role=tool", () => {
    expect(isUserMessageProtected(mk("tool", "b-2"))).toBe(false);
  });

  it("RF-CLM-030: protectUserMessages marks all user blocks as protected", () => {
    const blocks: BlockLike[] = [mk("user", "b-0"), mk("assistant", "b-1"), mk("user", "b-2")];
    const protectedBlocks = protectUserMessages(blocks);
    expect(protectedBlocks[0]?.protected).toBe(true);
    expect(protectedBlocks[1]?.protected).toBe(false);
    expect(protectedBlocks[2]?.protected).toBe(true);
  });

  it("RF-CLM-030: canEditBlock returns false for user messages", () => {
    const block = mk("user", "b-0");
    expect(canEditBlock(block, "edit")).toBe(false);
  });

  it("RF-CLM-030: canEditBlock returns true for non-user messages", () => {
    const block = mk("assistant", "b-1");
    expect(canEditBlock(block, "edit")).toBe(true);
  });

  it("RF-CLM-030: countUserBlocks returns the number of user-role blocks", () => {
    const blocks: BlockLike[] = [mk("user", "b-0"), mk("assistant", "b-1"), mk("user", "b-2")];
    expect(countUserBlocks(blocks)).toBe(2);
  });
});
