// RF-TURN-IDX-04: pi's framed row shows the turn index in the [ENV]/[AMBIENTE] frame title, styled like the title.
import { describe, expect, it } from "vitest";
import { renderEnvelopeFrames } from "../../src/repl/envelope.js";
const plain = (l: string) => l.replace(/\x1b\[[0-9;]*m/g, "");
const sec = (n: string, b: string) => "## [" + n + "]\n```text\n" + b + "\n```";
describe("RF-TURN-IDX-04 turn index in the frame title", () => {
  it.each(["AMBIENTE", "ENV"])("RF-TURN-IDX-04: %s title carries #N in the title style", (name) => {
    const out = renderEnvelopeFrames(sec(name, "lang=js node=22\nturn=#42 clm=on"), 80)!;
    expect(out[1]).toContain("\x1b[1;90m" + name + " #42");
  });
  it("RF-TURN-IDX-04: without a turn token the title is just the name", () => {
    expect(plain(renderEnvelopeFrames(sec("AMBIENTE", "lang=js"), 60)![1]!)).toMatch(/^│ AMBIENTE +│$/);
  });
  it("RF-TURN-IDX-04: a turn token in another section never alters its title", () => {
    expect(plain(renderEnvelopeFrames(sec("SAÍDA", "turn=#5"), 60)![1]!)).toMatch(/^│ SAÍDA +│$/);
  });
});
