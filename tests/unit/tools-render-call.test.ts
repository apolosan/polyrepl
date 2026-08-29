// RF-98: standardized renderCall header for both luarepl + pyrepl.
// Both tools must emit `<tool-name> script (<N> bytes)\n` where N is the UTF-8
// byte length of the user code argument. The trailing newline keeps the call
// preview visually separated from the body in the TUI.
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Text } from "@earendil-works/pi-tui";

describe("RF-98: luarepl.renderCall emits standardized `lua script (N bytes)\\n`", () => {
  it("RF-98: luarepl.renderCall emits the lua header with byte count + trailing newline", async () => {
    const mod = await import("../../src/tools/luarepl.js");
    const tool = mod.luareplTool;
    const code = "print('hello world')"; // 20 bytes
    expect(typeof tool.renderCall).toBe("function");
    const c = tool.renderCall({ code }, {} as never) as InstanceType<typeof Text>;
    // `text` is a private field in the .d.ts but is the canonical string accessor at runtime
    // (see pi-tui's Text class). Use a typed cast to silence tsc and read the value.
    const s = (c as unknown as { readonly text: string }).text ?? c.toString?.() ?? String(c);
    // Header line format: `lua script (20 bytes)` followed by newline.
    expect(s.startsWith("lua script (")).toBe(true);
    expect(s).toMatch(/^lua script \(\d+ bytes\)\n$/);
  }, 10_000);

  it("RF-98: luarepl.renderCall reflects the actual UTF-8 byte length (multi-byte aware)", async () => {
    const mod = await import("../../src/tools/luarepl.js");
    const c = mod.luareplTool.renderCall({ code: "é" }, {} as never) as InstanceType<typeof Text>;
    // `text` is a private field in the .d.ts but is the canonical string accessor at runtime
    // (see pi-tui's Text class). Use a typed cast to silence tsc and read the value.
    const s = (c as unknown as { readonly text: string }).text ?? c.toString?.() ?? String(c);
    // "é" in UTF-8 is 2 bytes (0xC3 0xA9).
    expect(s).toMatch(/^lua script \(2 bytes\)\n$/);
  }, 10_000);

  it("RF-98: luarepl.renderCall handles missing code argument gracefully (0 bytes)", async () => {
    const mod = await import("../../src/tools/luarepl.js");
    const c = mod.luareplTool.renderCall({}, {} as never) as InstanceType<typeof Text>;
    // `text` is a private field in the .d.ts but is the canonical string accessor at runtime
    // (see pi-tui's Text class). Use a typed cast to silence tsc and read the value.
    const s = (c as unknown as { readonly text: string }).text ?? c.toString?.() ?? String(c);
    expect(s).toMatch(/^lua script \(0 bytes\)\n$/);
  }, 10_000);
});

describe("RF-98: pyrepl.renderCall mirrors the luarepl pattern (`python script (N bytes)\\n`)", () => {
  it("RF-98: pyrepl.renderCall exists and emits the python header with byte count + trailing newline", async () => {
    const mod = await import("../../src/tools/pyrepl.js");
    const tool = mod.pyreplTool;
    expect(typeof tool.renderCall).toBe("function");
    const code = "print('hello')"; // 14 bytes
    const c = tool.renderCall({ code }, {} as never) as InstanceType<typeof Text>;
    // `text` is a private field in the .d.ts but is the canonical string accessor at runtime
    // (see pi-tui's Text class). Use a typed cast to silence tsc and read the value.
    const s = (c as unknown as { readonly text: string }).text ?? c.toString?.() ?? String(c);
    expect(s.startsWith("python script (")).toBe(true);
    expect(s).toMatch(/^python script \(\d+ bytes\)\n$/);
  }, 10_000);

  it("RF-98: pyrepl.renderCall reflects the actual UTF-8 byte length (multi-byte aware)", async () => {
    const mod = await import("../../src/tools/pyrepl.js");
    const c = mod.pyreplTool.renderCall({ code: "é" }, {} as never) as InstanceType<typeof Text>;
    // `text` is a private field in the .d.ts but is the canonical string accessor at runtime
    // (see pi-tui's Text class). Use a typed cast to silence tsc and read the value.
    const s = (c as unknown as { readonly text: string }).text ?? c.toString?.() ?? String(c);
    expect(s).toMatch(/^python script \(2 bytes\)\n$/);
  }, 10_000);

  it("RF-98: pyrepl.renderCall handles missing code argument gracefully (0 bytes)", async () => {
    const mod = await import("../../src/tools/pyrepl.js");
    const c = mod.pyreplTool.renderCall({}, {} as never) as InstanceType<typeof Text>;
    // `text` is a private field in the .d.ts but is the canonical string accessor at runtime
    // (see pi-tui's Text class). Use a typed cast to silence tsc and read the value.
    const s = (c as unknown as { readonly text: string }).text ?? c.toString?.() ?? String(c);
    expect(s).toMatch(/^python script \(0 bytes\)\n$/);
  }, 10_000);
});

describe("RF-98: cross-tool uniformity — both tools report the SAME shape", () => {
  it("RF-98: for the same code argument, both headers have the same byte count", async () => {
    const luaMod = await import("../../src/tools/luarepl.js");
    const pyMod = await import("../../src/tools/pyrepl.js");
    const code = "x = 42; print(x)"; // 16 bytes
    const luaC = luaMod.luareplTool.renderCall({ code }, {} as never) as InstanceType<typeof Text>;
    const pyC = pyMod.pyreplTool.renderCall({ code }, {} as never) as InstanceType<typeof Text>;
    const luaS = (luaC as unknown as { readonly text: string }).text ?? luaC.toString?.() ?? String(luaC);
    const pyS = (pyC as unknown as { readonly text: string }).text ?? pyC.toString?.() ?? String(pyC);
    const luaBytes = Number(luaS.match(/\((\d+) bytes\)/)?.[1]);
    const pyBytes = Number(pyS.match(/\((\d+) bytes\)/)?.[1]);
    expect(luaBytes).toBe(Buffer.byteLength(code, "utf8"));
    expect(pyBytes).toBe(Buffer.byteLength(code, "utf8"));
    expect(luaBytes).toBe(pyBytes);
  }, 10_000);
});
