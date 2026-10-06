// RNF-26 (protocol hygiene): protocol frames are framing, never user output.
//
// Reported defect: a stale JS frame (`<<JSREPL:<nonce>:OK:>>`) stayed in the
// session leftover after its own turn resolved and was prepended to the NEXT
// turn output — it rendered as the first line of [OUTPUT].
import { describe, expect, it } from "vitest";
import { stripReplNoise } from "../../src/repl/protocol.js";

const FRAMES = [
  "<<JSREPL:ab12cd34:OK:>>",
  "<<JSREPL:ab12cd34:OK:6869>>",
  "<<JSREPL:ab12cd34:ERR:6f6f7073>>",
  "<<JSREPL:ab12cd34:REQ:0100>>",
  "<<JSREPL_RET>>6869",
  "<<LUAREPL:ab12cd34:OK>>",
  "<<LUAREPL:ab12cd34:ERR:6f6f7073>>",
  "<<LUAREPL_RET>>6869",
  "<<PYREPL:ab12cd34:OK>>",
  "<<PYREPL_RET>>6869",
];

describe("stripReplNoise — protocol frames (RNF-26)", () => {
  it.each(FRAMES)("RNF-26: drops the stale frame %s and keeps the user output", (frame) => {
    expect(stripReplNoise(frame + "\nhello\n", { firstRead: false })).toBe("hello\n");
    expect(stripReplNoise("hello\n" + frame + "\n", { firstRead: false })).toBe("hello\n");
    expect(stripReplNoise(frame + "\n", { firstRead: false })).toBe("");
  });

  it("RNF-26: keeps output that merely resembles framing", () => {
    const text = "a << b\nnot <<JSREPL x>>\nJSREPL is a protocol prefix\nx >> y\n";
    expect(stripReplNoise(text, { firstRead: false })).toBe(text);
  });

  it("RF-01 regression: the banner and the prompt prefix are still stripped", () => {
    expect(
      stripReplNoise("Lua 5.5.1  Copyright (C) 1994-2026 Lua.org, PUC-Rio\n> 42\n", { firstRead: true }),
    ).toBe("42\n");
    expect(stripReplNoise("> x > y\n", { firstRead: true })).toBe("x > y\n");
  });
});
