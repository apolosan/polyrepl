// Persistent REPL session: spawn of the pure Lua interpreter in -i mode,
// per-turn sentinel protocol, Memento snapshot/restore (RF-03),
// SIGKILL timeout (RNF-02), and automatic re-spawn with restore (RNF-04).
// USER DECISION (2026-08-26): no rep.lua/luarepl — active interpreter is direct.
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverInterpreter } from "./interpreter.js";
import { parseSentinelLine, randomNonce, stripReplNoise } from "./protocol.js";
import { buildHostCallTurnChunk, buildHostResumeChunk, buildTurnChunk } from "./turnchunk.js";
export interface SessionOptions {
  projectRoot: string;
  luaBin?: string;
}
export interface SnapshotInfo {
  path: string;
  bytes: number;
  keyCount: number;
  keys: string[];
}
export interface ExecuteOptions {
  timeoutMs: number;
  /** RF-09: abort interrupts the turn immediately (kills the subprocess). */
  signal?: AbortSignal;
}
export type TurnResult =
  | {
    ok: true;
    output: string;
    returns: string[];
    /** presente quando o turno pausou em yield aguardando o host (RF-13) */
    hostReq?: { kind: string; prompt: string };
  }
  | { ok: false; error: string; output: string };
const INIT_PREAMBLE = `
LUAREPL_LOADFN = loadstring or load
LUAREPL_HEX = function(s)
  return (s:gsub(".", function(c) return string.format("%02x", c:byte()) end))
end
AGENT_STATE = AGENT_STATE or {}
LUAREPL_DUMP = function(p)
  local function ser(v, d)
    local t = type(v)
    if t == "string" then return string.format("%q", v)
    elseif t == "number" or t == "boolean" then return tostring(v)
    elseif t == "table" and d < 32 then
      local parts = {}
      for k, vv in pairs(v) do
        parts[#parts + 1] = "[" .. ser(k, d + 1) .. "]=" .. ser(vv, d + 1)
      end
      return "{\" .. table.concat(parts, ",") .. "}"
    else
      return "nil"
    end
  end
  local f = io.open(p, "w")
  if not f then return -1 end
  f:write("AGENT_STATE=", ser(AGENT_STATE, 0), "\\n")
  f:close()
  local n = 0
  for _ in pairs(AGENT_STATE) do n = n + 1 end
  return n
end
llm_query = function(prompt, _opts)
  return coroutine.yield({ kind = "llm_query", prompt = tostring(prompt) })
end
rlm_query = function(query, ctx, _opts)
  return coroutine.yield({ kind = "llm_query", prompt = tostring(query) .. "\\n\\n<context>\\n" .. tostring(ctx or "") .. "\\n</context>" })
end
`;
export class LuaReplSession {
  private child: ChildProcess | null = null;
  private leftover = "";
  private firstReadDone = false;
  private killedByUser = false;
  private luaBin = "";
  private echoSkipped = false;
  private pendingEchoLine = "";
  public luaVersion = "";
  /** Binário do interpretador resolvido (rótulo [ENV] verídico). */
  public interpreterBin = "";
  public agentVersion = 1;
  constructor(public readonly projectRoot: string) {}
  /** Canonical factory (AGENTS.md §5 RF-03 pattern): session ready, snapshot restored. */
  static async start(opts: Partial<SessionOptions> & { projectRoot: string }): Promise<LuaReplSession> {
    const session = new LuaReplSession(opts.projectRoot);
    await session.start(opts);
    return session;
  }
  get snapshotPath(): string {
    return path.join(this.projectRoot, ".agent", "snapshots", "agent_state.lua");
  }
  /** RF-08/RNF-04: resolves the interpreter, spawns it in -i mode, installs the preamble. */
  async start(opts: Partial<SessionOptions> = {}): Promise<void> {
    this.killedByUser = false;
    const interp = await discoverInterpreter(opts.luaBin ? { envLua: opts.luaBin } : {});
    this.luaBin = interp.bin;
    // -i forces interactive mode => line-by-line processing with the pipe open
    // (without the flag, lua treats stdin as a script file and only runs at EOF).
    this.interpreterBin = interp.bin;
    const child = spawn(interp.bin, ["-i"], { stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    child.on("exit", () => {
      if (this.child === child && !this.killedByUser) this.child = null;
    });
    this.leftover = "";
    this.firstReadDone = false;
    // Preamble via buildTurnChunk => single physical line + own sentinel.
    const initRes = await this.executeRaw(INIT_PREAMBLE, 10_000);
    if (!initRes.ok) throw new Error(`failed to initialise REPL: ${initRes.error}`);    // Helpers library (RF-33..RF-43): pure-Lua source injected at every spawn.
    // Lives beside dist/repl/session.js -> dist/lua/helpers.lua (and src/lua in tests).
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    const luaDir = path.resolve(moduleDir, "..", "lua");
    const helpersSrc = fs.readFileSync(path.join(luaDir, "helpers.lua"), "utf8");
    const bridgePath = path.join(luaDir, "mcp-bridge.mjs");
    const luaQ = (str: string): string =>
      '"' + str.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r") + '"';
    const globalsChunk =
      `LUAREPL_PROJECT_ROOT = ${luaQ(this.projectRoot)}\n` +
      `LUAREPL_MCP_BRIDGE = ${luaQ(JSON.stringify(process.execPath) + " " + JSON.stringify(bridgePath))}` +
      `LUAREPL_HELPERS_DIR = ${luaQ(path.join(luaDir, "helpers") + "/")}`;
    const gres = await this.executeRaw(globalsChunk, 5000);
    if (!gres.ok) throw new Error(`failed to initialise helpers globals: ${gres.error}`);
    let level = 1;
    while (helpersSrc.includes("]" + "=".repeat(level) + "]")) level++;
    const open = "[" + "=".repeat(level) + "[";
    const close = "]" + "=".repeat(level) + "]";
    const helpersChunk = `assert(LUAREPL_LOADFN(${open}\n${helpersSrc}\n${close}, "@helpers.lua"))()`;
    const hres = await this.executeRaw(helpersChunk, 10_000);
    if (!hres.ok) throw new Error(`failed to load helpers library: ${hres.error}`);
    const verRes = await this.executeRaw("return _VERSION", 5000);
    if (verRes.ok && verRes.returns[0]) this.luaVersion = verRes.returns[0];
    // RF-03 restore: an existing snapshot is loaded silently (absent = ok)
    if (fs.existsSync(this.snapshotPath)) {
      const escPath = this.snapshotPath.replace(/[[\]]/g, "");
      const rn = randomNonce();
      const chunk =
        `do local __f=loadfile([==[${escPath}]==]);` +
        `if not __f then io.write("<<LUAREPL:${rn}:ERR:"..LUAREPL_HEX("restore: loadfile failed")..">>\\n") ` +
        `else local ok,err=pcall(__f);if not ok then io.write("<<LUAREPL:${rn}:ERR:"..LUAREPL_HEX(tostring(err))..">>\\n") else io.write("<<LUAREPL:${rn}:OK>>\\n") end end end`;
      const res = await this.writeAndCollect(chunk + "\n", 10_000, rn);
      if (!res.ok) throw new Error(`snapshot restore failed: ${res.error}`);
    }
  }
  /** RF-02: executes code in the live process; globals persist across turns. */
  async execute(code: string, opts: ExecuteOptions): Promise<TurnResult> {
    // RF-09/RNF-05: a pre-aborted signal fails immediately, without spawn or execution
    if (opts.signal?.aborted) {
      return { ok: false, error: "turn cancelled by abort signal", output: "" };
    }
    await this.ensureAlive();
    return this.executeRaw(code, opts.timeoutMs, opts.signal);
  }
  /** RNF-03/RF-03: serialises AGENT_STATE to disk; returns dump metadata. */
  async persistSnapshot(opts: ExecuteOptions): Promise<SnapshotInfo> {
    await this.ensureAlive();
    fs.mkdirSync(path.dirname(this.snapshotPath), { recursive: true });
    const escPath = this.snapshotPath.replace(/[[\]]/g, "");
    const nonce = randomNonce();
    const chunk =
      `do local ks={};for k in pairs(AGENT_STATE or {}) do ks[#ks+1]=tostring(k) end;` +
      `table.sort(ks);local n=(LUAREPL_DUMP and LUAREPL_DUMP([==[${escPath}]==])) or -1;` +
      `io.write("<<LUAREPL_RET>>"..LUAREPL_HEX(tostring(#ks)).."\\n");` +
      `io.write("<<LUAREPL_RET>>"..LUAREPL_HEX(table.concat(ks,",")).."\\n");` +
      `io.write("<<LUAREPL_RET>>"..LUAREPL_HEX(tostring(n)).."\\n");` +
      `io.write("<<LUAREPL:${nonce}:OK>>\\n") end`;
    const res = await this.writeAndCollect(chunk + "\n", opts.timeoutMs, nonce);
    if (!res.ok) throw new Error(`AGENT_STATE dump failed: ${res.error}`);
    const keyCount = Number(res.returns[0] ?? "0");
    const keysJoined = res.returns[1] ?? "";
    const keys = keysJoined.length > 0 ? keysJoined.split(",") : [];
    const bytes = fs.existsSync(this.snapshotPath) ? fs.statSync(this.snapshotPath).size : 0;
    if (keyCount < 0 || bytes === 0) {
      throw new Error(`AGENT_STATE dump failed: io.open returned nil for ${this.snapshotPath}`);
    }
    return { path: this.snapshotPath, bytes, keyCount, keys };
  }
  /** RF-66: one-shot catalog text generated by the Lua helper registry itself. */
  async getHelpersCatalog(timeoutMs = 5000): Promise<string> {
    await this.ensureAlive();
    const res = await this.executeRaw("return helpers.catalog()", timeoutMs);
    if (!res.ok) throw new Error(`helpers catalog query failed: ${res.error}`);
    const raw = res.returns[0] ?? "";
    const text = getHelpersPreamble() + "\n\n" + raw;
    if (text.length === 0) throw new Error("helpers catalog query returned no text");
    return text;
  }
  /** Kills the process WITHOUT the normal flow — used in resilience tests (RNF-04). */
  simulateCrash(): void {
    this.child?.kill("SIGKILL");
    this.child = null;
  }
  kill(): void {
    this.killedByUser = true;
    this.child?.kill();
    this.child = null;
  }
  /**
   * RF-13 (M1): runs a script with host sub-call support.
   * Lua yield => REQ sentinel => TS handler => resume with the result.
   * A single deadline covers every stage; abort kills the subprocess.
   */
  async execWithHostCalls(
    script: string,
    handler: (req: { kind: string; prompt: string }) => Promise<string>,
    opts?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<TurnResult> {
    await this.ensureAlive();
    const deadline = Date.now() + Math.max(1, opts?.timeoutMs ?? 30000);
    let accumulated = "";
    let arg: string = script;
    let isResume = false;
    for (;;) {
      const nonce = randomNonce();
      const chunk = isResume
        ? buildHostResumeChunk(arg, nonce)
        : buildHostCallTurnChunk(arg, nonce);
      const remaining = Math.max(1, deadline - Date.now());
      const res = await this.writeAndCollect(chunk + "\n", remaining, nonce, opts?.signal);
      accumulated += res.output;
      if (!res.ok) return { ok: false, error: res.error, output: accumulated };
      if (res.hostReq) {
        try {
          arg = await handler(res.hostReq);
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
            output: accumulated,
          };
        }
        isResume = true;
        continue;
      }
      return { ok: true, output: accumulated, returns: res.returns };
    }
  }
  // ---------- internals ----------
  private async ensureAlive(): Promise<void> {
    if (this.child) return;
    if (this.killedByUser) throw new Error("session closed explicitly");
    await this.start({ luaBin: this.luaBin || undefined });
    this.agentVersion++;
  }
  private executeRaw(code: string, timeoutMs: number, signal?: AbortSignal): Promise<TurnResult> {
    const nonce = randomNonce();
    const chunk = buildTurnChunk(code, nonce);
    return this.writeAndCollect(chunk + "\n", timeoutMs, nonce, signal);
  }
  private writeAndCollect(
    line: string,
    timeoutMs: number,
    nonce: string,
    signal?: AbortSignal,
  ): Promise<TurnResult> {
    const child = this.child;
    if (!child || !child.stdin || !child.stdout) {
      return Promise.resolve({ ok: false, error: "subprocess dead", output: "" });
    }
    const stdin = child.stdin;
    const stdout = child.stdout;
    return new Promise<TurnResult>((resolve) => {
      let settled = false;
      let retsBuffered = false;
      const pendingReturns: string[] = [];
      const collectBuffer: string[] = [];
      const collectedText = () => collectBuffer.join("");
      const timer = setTimeout(() => {
        cleanup();
        settled = true;
        // RNF-02: infinite loop => SIGKILL; next call re-spawns (RNF-04)
        this.simulateCrash();
        resolve({
          ok: false,
          error: `execution timed out after ${timeoutMs}ms`,
          output: stripReplNoise(collectedText(), { firstRead: !this.firstReadDone }),
        });
      }, timeoutMs);
      const onExit = (): void => {
        if (!settled) {
          cleanup();
          settled = true;
          this.child = null;
          resolve({
            ok: false,
            error: "repl process exited before sentinel",
            output: stripReplNoise(collectedText(), { firstRead: !this.firstReadDone }),
          });
        }
      };
      const cleanup = (): void => {
        clearTimeout(timer);
        stdout.off("data", onData);
        child.off("exit", onExit);
        signal?.removeEventListener("abort", onAbort);
      };
      // RF-09: abort during the turn kills the subprocess immediately (RNF-05 <1s)
      const onAbort = (): void => {
        if (settled) return;
        cleanup();
        settled = true;
        this.simulateCrash();
        resolve({
          ok: false,
          error: "turn cancelled by abort signal",
          output: stripReplNoise(collectedText(), { firstRead: !this.firstReadDone }),
        });
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }
      const onData = (buf: Buffer): void => {
        if (settled) return;
        this.leftover += buf.toString("utf8");
        for (;;) {
          const nl = this.leftover.indexOf("\n");
          if (nl < 0) break;
          const lineOut = this.leftover.slice(0, nl);
          this.leftover = this.leftover.slice(nl + 1);
          // Interactive mode echoes input (pasted prompt: "> <line>");
          // normalises prompt prefixes ONLY for the echo comparison
          if (!this.echoSkipped) {
            const bare = lineOut.replace(/^(?:> )+/, "");
            if (bare === this.pendingEchoLine) {
              this.echoSkipped = true;
              continue;
            }
          }
          const sentinel = parseSentinelLine(lineOut.trim());
          if (sentinel && sentinel.nonce === nonce) {
            const output = stripReplNoise(collectedText(), { firstRead: !this.firstReadDone });
            this.firstReadDone = true;
            cleanup();
            settled = true;
            settled = true;
            if (sentinel.kind === "req") {
              const parts = sentinel.payload.split("\x01");
              cleanup();
              settled = true;
              resolve({
                ok: true,
                output,
                returns: [],
                hostReq: { kind: parts[0] ?? "", prompt: parts.slice(1).join("\x01") },
              });
              return;
            }
            if (sentinel.kind === "ok") {
              resolve({ ok: true, output, returns: retsBuffered ? pendingReturns : [] });
            } else {
              resolve({ ok: false, error: sentinel.error, output });
            }
            return;
          }
          if (lineOut.startsWith("<<LUAREPL_RET>>")) {
            const hex = lineOut.slice("<<LUAREPL_RET>>".length).trim();
            pendingReturns.push(Buffer.from(hex, "hex").toString("utf8"));
            retsBuffered = true;
            continue;
          }
          collectBuffer.push(lineOut + "\n");
        }
      };
      stdout.on("data", onData);
      child.once("exit", onExit);
      this.echoSkipped = false;
      this.pendingEchoLine = line.trimEnd();
      stdin.write(line);
    });
  }
}
/** RF-66h: motivation preamble for [HELPERS] catalog. */
/** RF-66h: motivation preamble for [HELPERS] catalog. */
/** RF-66h: motivation preamble for [HELPERS] catalog. */
export function getHelpersPreamble(): string {
  return [
    "Prefer helpers over raw Lua stdlib -- they save tokens, enforce safety guards, and catch errors early.",
    "Apply design principles when choosing helpers:",
    "  SOLID: SRP (one helper = one job), OCP (extend via composition, not mutation), LSP (helpers are predictable), DIP (depend on helpers, not raw stdlib), ISP (use only what you need).",
    "  DRY: reuse helpers instead of rewriting logic; duplication breeds inconsistency and bugs.",
    "  KISS: pick the simplest helper that fits -- clear logic over clever abstraction.",
    "  YAGNI: do not invent wrappers for hypothetical needs; build only what the current task demands.",
    "  SoC: helpers handle I/O and low-level logic; your script handles orchestration.",
    "  Fail Fast: helpers validate inputs early and fail with clear errors -- never silently swallow failures.",
    "io.open -> fs.read_file | os.execute -> sh.run | io.write -> fs.write_file | manual concat -> json.encode",
  ].join("\n");
}
