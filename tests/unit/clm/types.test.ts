// tests/unit/clm/types.test.ts
// Shared types smoke-tests — ensure type guards validate the wire format.
import { describe, expect, it } from "vitest";
import {
  isLiveContextMessage,
  isDocumentBlock,
  type LiveContextMessage,
  type DocumentBlock,
} from '../../../src/clm/types.js';

const sampleMsg: LiveContextMessage = { role: "user", content: "hi", timestamp: 1 };
const sampleBlock: DocumentBlock = {
  index: 0, id: "b-1", role: "user", protected: false,
  header: "[0] user (b-1)", body: "hi", source: sampleMsg,
};

describe("clm/types", () => {
  it("isLiveContextMessage accepts well-formed message", () => {
    expect(isLiveContextMessage(sampleMsg)).toBe(true);
  });
  it("isLiveContextMessage rejects null", () => {
    expect(isLiveContextMessage(null)).toBe(false);
  });
  it("isLiveContextMessage rejects missing role", () => {
    expect(isLiveContextMessage({ content: "x" })).toBe(false);
  });
  it("isLiveContextMessage rejects non-string role", () => {
    expect(isLiveContextMessage({ role: 5 })).toBe(false);
  });
  it("isDocumentBlock accepts well-formed block", () => {
    expect(isDocumentBlock(sampleBlock)).toBe(true);
  });
  it("isDocumentBlock rejects missing required keys", () => {
    expect(isDocumentBlock({ index: 0 })).toBe(false);
  });
});
