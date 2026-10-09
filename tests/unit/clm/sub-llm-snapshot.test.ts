// tests/unit/clm/sub-llm-snapshot.test.ts
// Item 5: sub-LLMs (context/subtasks/reflection) accept an optional MirrorSnapshot
// and surface it in the prompt. Backward-compatible: absent snapshot = old prompt.
import { describe, expect, it } from "vitest";
import { buildContextPrompt } from "../../../src/repl/context.js";
import { makeMirrorSnapshot } from "../../../src/clm/mirror-snapshot.js";
import { renderContextDocument } from "../../../src/clm/context-document.js";
import type { ActionEvidence } from "../../../src/repl/context.js";

const SAMPLE: ActionEvidence = {
  input: "return 1+1",
  output: "2",
  ok: true,
  durationMs: 0,
};

function snapForSession(): ReturnType<typeof makeMirrorSnapshot> {
  const snap = renderContextDocument(
    [
      { role: "user", content: "hello", timestamp: 1 },
      { role: "assistant", content: "hi", timestamp: 2 },
    ],
    { revision: 5, documentSeed: "test" },
  );
  return makeMirrorSnapshot(snap, "session-abc");
}

describe("sub-LLMs accept MirrorSnapshot (RF-W5)", () => {
  it("RF-W5.1: when a snapshot is provided, the prompt carries the [MIRROR] tag", () => {
    const snap = snapForSession();
    const prompt = buildContextPrompt(SAMPLE, { mirrorSnapshot: snap });
    expect(prompt).toMatch(/MIRROR/);
    expect(prompt).toMatch(/session-abc/);
    // headers are summarised in the prompt (one per block)
    expect(prompt).toMatch(/\[0\]\s+user/);
    expect(prompt).toMatch(/\[1\]\s+assistant/);
  });

  it("RNF-W5.2: when no snapshot is provided, the prompt omits the [MIRROR] tag (backward compat)", () => {
    const prompt = buildContextPrompt(SAMPLE, {});
    expect(prompt).not.toMatch(/\[MIRROR\]/);
  });

  it("RF-W5.3: bodiesById(requestedIds) returns redacted body of the requested block", () => {
    const snap = snapForSession();
    const bodies = snap.bodiesById([snap.headers[0]!.id]);
    expect(bodies.size).toBe(1);
    // body is redacted + a string
    expect(typeof bodies.get(snap.headers[0]!.id)).toBe("string");
  });
});
