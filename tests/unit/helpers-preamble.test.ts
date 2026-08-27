// tests/unit/helpers-preamble.test.ts — [HELPERS] motivation preamble tests.
//
// The [HELPERS] section must include a motivation preamble before the catalog
// that tells the agent to always prefer helpers over raw stdlib for token savings.

import { describe, it, expect } from "vitest";
import { getHelpersPreamble } from "../../src/repl/session.js";

describe("RF-66h: [HELPERS] motivation preamble", () => {
  it("preamble mentions token savings", () => {
    expect(getHelpersPreamble()).toContain("token");
  });

  it("preamble mentions execution safety/speed", () => {
    const p = getHelpersPreamble().toLowerCase();
    expect(p).toMatch(/safe|speed|error|guard/);
  });

  it("preamble tells agent to always use helpers", () => {
    const p = getHelpersPreamble().toLowerCase();
    expect(p).toMatch(/must|always|prefer/);
  });

  it("preamble gives concrete migration examples (io.open -> fs.read_file)", () => {
    expect(getHelpersPreamble()).toContain("io.open");
    expect(getHelpersPreamble()).toContain("fs.read_file");
  });

  it("preamble gives concrete migration examples (os.execute -> sh.run)", () => {
    expect(getHelpersPreamble()).toContain("os.execute");
    expect(getHelpersPreamble()).toContain("sh.run");
  });

  it("preamble is under 600 bytes (concise by design)", () => {
    expect(getHelpersPreamble().length).toBeLessThan(600);
  });

  it("preamble mentions SOLID, DRY, YAGNI, KISS, SoC principles", () => {
    const p = getHelpersPreamble().toLowerCase();
    expect(p).toContain("solid");
    expect(p).toContain("dry");
    expect(p).toContain("yagni");
    expect(p).toContain("kiss");
    expect(p).toContain("soc");
  });
});
