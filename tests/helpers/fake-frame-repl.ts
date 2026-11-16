// tests/helpers/fake-frame-repl.ts
//
// A scriptable stand-in for the Julia / SBCL bridge process: it speaks the host's input framing
// (`<nonce> b64:<code>`) and answers with EXACTLY the bytes a test dictates, so the host-side
// stdout parser can be driven through chunking, noise, oversize and split-UTF-8 scenarios that a
// real interpreter cannot reproduce deterministically. The last line of the decoded code is a JSON
// `FakeCommand`; `{N}` in any text step is replaced by the request nonce.
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type FakeStep =
  | { text: string; repeat?: number }
  | { bytes: number[] }
  | { sleep: number };

export interface FakeCommand { steps: FakeStep[] }

const SCRIPT = `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
if (process.env.FAKE_PID_FILE) writeFileSync(process.env.FAKE_PID_FILE, String(process.pid));
process.stdout.on("error", () => process.exit(0));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const write = (chunk) => new Promise((r) => { if (process.stdout.write(chunk)) r(); else process.stdout.once("drain", r); });
const rl = createInterface({ input: process.stdin });
rl.on("close", () => process.exit(0));
rl.on("line", async (line) => {
  const sp = line.indexOf(" ");
  const nonce = line.slice(0, sp);
  const code = Buffer.from(line.slice(sp + 1).replace(/^b64:/, ""), "base64").toString("utf8");
  const cmd = JSON.parse(code.trim().split("\\n").pop());
  for (const step of cmd.steps) {
    if (step.sleep !== undefined) { await sleep(step.sleep); continue; }
    if (step.bytes) { await write(Buffer.from(step.bytes)); continue; }
    const text = step.text.replaceAll("{N}", nonce);
    for (let i = 0; i < (step.repeat ?? 1); i++) await write(text);
  }
});
`;

/** Writes the fake interpreter into a fresh temp dir and returns its executable path. */
export function writeFakeFrameRepl(): string {
  const dir = mkdtempSync(join(tmpdir(), "polyrepl-fake-repl-"));
  const file = join(dir, "fake-repl.mjs");
  writeFileSync(file, SCRIPT);
  chmodSync(file, 0o755);
  return file;
}

/** Encodes a command as the turn's code (the host prepends its own MCP prelude lines). */
export function fakeCode(...steps: FakeStep[]): string {
  return JSON.stringify({ steps } satisfies FakeCommand);
}
