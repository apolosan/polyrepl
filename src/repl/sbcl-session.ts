// src/repl/sbcl-session.ts
// RF-LP-41..50: long-lived SBCL REPL session with persistent AGENT_STATE.
// Spawns `sbcl --script` once, keeps the child running, drains prelude once,
// routes each turn as `<nonce> <code>` over stdin and reads
// `<<LISPREPL:<nonce>:<KIND>:<payload>>` from stdout.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SbclBackend } from "./backend-sbcl.js";

const BRIDGE_PATH = resolve(
  fileURLToPath(import.meta.url),
  "../../sbcl/bridge.lisp",
);

export interface SbclExecuteResult {
  ok: boolean;
  value: string;
  error?: string;
}

let cleanupRegistered = false;

function registerGlobalCleanup() {
  if (cleanupRegistered) return;
  cleanupRegistered = true;
  for (const ev of ["exit", "SIGINT", "SIGTERM", "beforeExit"] as const) {
    process.on(ev, () => {
      for (const s of sessions.values()) s.kill();
    });
  }
}

export class SbclReplSession {
  private child: ChildProcess | null = null;
  private buf = "";
  private pending = new Map<string, (r: SbclExecuteResult) => void>();
  private version: string;
  private startedAt: number;

  constructor(version = "2.4.0") {
    this.version = version;
    this.startedAt = Date.now();
  }

  start(): void {
    if (this.child) return;
    if (!existsSync(BRIDGE_PATH)) {
      throw new Error(`SBCL bridge not found at ${BRIDGE_PATH}`);
    }
    this.child = spawn("sbcl", ["--script", BRIDGE_PATH], { stdio: ["pipe", "pipe", "pipe"] });
    this.child.stderr?.on("data", () => {});
    this.child.stdout?.on("data", (chunk) => {
      this.buf += chunk.toString("utf8");
      this.drainSentinels();
    });
    this.child.on("error", (err) => {
      for (const cb of this.pending.values()) cb({ ok: false, value: "", error: err.message });
      this.pending.clear();
    });
    this.child.on("close", () => {
      this.child = null;
      for (const cb of this.pending.values()) cb({ ok: false, value: "", error: "bridge closed" });
      this.pending.clear();
    });
    const preamble = new SbclBackend().preamble({ projectRoot: "", version: this.version });
    this.child.stdin?.write(preamble + "\n");
    this.child.stdin?.write("@polyrepl-prelude-end\n");
  }

  private drainSentinels(): void {
    const re = /<<LISPREPL:([0-9a-f]+):(OK|ERR|REQ):(.*?)>>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(this.buf)) !== null) {
      const nonce = m[1]!;
      const kind = m[2]!;
      const payload = m[3]!;
      this.buf = this.buf.slice(m.index! + m[0]!.length);
      re.lastIndex = 0;
      const cb = this.pending.get(nonce);
      if (!cb) continue;
      this.pending.delete(nonce);
      if (kind === "OK") cb({ ok: true, value: payload });
      else if (kind === "ERR") cb({ ok: false, value: "", error: payload });
    }
  }

  async execute(code: string, timeoutMs = 30_000): Promise<SbclExecuteResult> {
    this.start();
    if (!this.child?.stdin?.writable) {
      return { ok: false, value: "", error: "session not writable" };
    }
    const nonce = randomBytes(4).toString("hex");
    return new Promise<SbclExecuteResult>((resolveP) => {
      const timer = setTimeout(() => {
        this.pending.delete(nonce);
        resolveP({ ok: false, value: "", error: `timeout after ${timeoutMs}ms` });
      }, timeoutMs);
      this.pending.set(nonce, (r) => {
        clearTimeout(timer);
        resolveP(r);
      });
      this.child!.stdin!.write(`${nonce} ${code}\n`);
    });
  }

  kill(): void {
    this.child?.kill("SIGKILL");
    this.child = null;
    for (const cb of this.pending.values()) cb({ ok: false, value: "", error: "killed" });
    this.pending.clear();
  }
}

const sessions = new Map<string, SbclReplSession>();

export function getSbclSession(projectRoot = ""): SbclReplSession {
  registerGlobalCleanup();
  let s = sessions.get(projectRoot);
  if (!s || !s["child"]) {
    s = new SbclReplSession();
    sessions.set(projectRoot, s);
  }
  return s;
}
