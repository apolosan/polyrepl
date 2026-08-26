// Sessão REPL persistente: spawn do interpretador Lua puro em modo -i,
// protocolo sentinel por turno, snapshot/restore Memento (RF-03),
// timeout SIGKILL (RNF-02) e re-spawn automático com restore (RNF-04).
// DECISÃO DO USUÁRIO (2026-08-26): sem rep.lua/luarepl — interpretador ativo direto.
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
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
  /** RF-09: abort interrompe o turno imediatamente (mata subprocesso). */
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

  /** Fábrica canônica (padrão RF-03 do AGENTS.md §5): sessão pronta, snapshot restaurado. */
  static async start(opts: Partial<SessionOptions> & { projectRoot: string }): Promise<LuaReplSession> {
    const session = new LuaReplSession(opts.projectRoot);
    await session.start(opts);
    return session;
  }

  get snapshotPath(): string {
    return path.join(this.projectRoot, ".agent", "snapshots", "agent_state.lua");
  }

  /** RF-08/RNF-04: resolve interpretador, spawna em modo -i e instala o preamble. */
  async start(opts: Partial<SessionOptions> = {}): Promise<void> {
    this.killedByUser = false;
    const interp = await discoverInterpreter(opts.luaBin ? { envLua: opts.luaBin } : {});
    this.luaBin = interp.bin;

    // -i força modo interativo => processamento linha-a-linha com pipe aberto
    // (sem a flag, lua trata stdin como script-arquivo e só executa no EOF).
    this.interpreterBin = interp.bin;
    const child = spawn(interp.bin, ["-i"], { stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    child.on("exit", () => {
      if (this.child === child && !this.killedByUser) this.child = null;
    });

    this.leftover = "";
    this.firstReadDone = false;

    // Preamble via buildTurnChunk => linha física única + sentinel próprio.
    const initRes = await this.executeRaw(INIT_PREAMBLE, 10_000);
    if (!initRes.ok) throw new Error(`falha ao inicializar REPL: ${initRes.error}`);

    const verRes = await this.executeRaw("return _VERSION", 5000);
    if (verRes.ok && verRes.returns[0]) this.luaVersion = verRes.returns[0];

    // RF-03 restore: snapshot existente carregado silenciosamente (ausente = ok)
    if (fs.existsSync(this.snapshotPath)) {
      const escPath = this.snapshotPath.replace(/[[\]]/g, "");
      const rn = randomNonce();
      const chunk =
        `do local __f=loadfile([==[${escPath}]==]);` +
        `if not __f then io.write("<<LUAREPL:${rn}:ERR:"..LUAREPL_HEX("restore: loadfile falhou")..">>\\n") ` +
        `else local ok,err=pcall(__f);if not ok then io.write("<<LUAREPL:${rn}:ERR:"..LUAREPL_HEX(tostring(err))..">>\\n") else io.write("<<LUAREPL:${rn}:OK>>\\n") end end end`;
      const res = await this.writeAndCollect(chunk + "\n", 10_000, rn);
      if (!res.ok) throw new Error(`restore de snapshot falhou: ${res.error}`);
    }
  }

  /** RF-02: executa código no processo vivo; globals persistem entre turnos. */
  async execute(code: string, opts: ExecuteOptions): Promise<TurnResult> {
    // RF-09/RNF-05: sinal já-abortado falha imediatamente, sem spawn nem execução
    if (opts.signal?.aborted) {
      return { ok: false, error: "turn cancelled by abort signal", output: "" };
    }
    await this.ensureAlive();
    return this.executeRaw(code, opts.timeoutMs, opts.signal);
  }

  /** RNF-03/RF-03: serializa AGENT_STATE para disco; retorna metadados do dump. */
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
    if (!res.ok) throw new Error(`dump de AGENT_STATE falhou: ${res.error}`);
    const keyCount = Number(res.returns[0] ?? "0");
    const keysJoined = res.returns[1] ?? "";
    const keys = keysJoined.length > 0 ? keysJoined.split(",") : [];
    const bytes = fs.existsSync(this.snapshotPath) ? fs.statSync(this.snapshotPath).size : 0;
    if (keyCount < 0 || bytes === 0) {
      throw new Error(`dump de AGENT_STATE falhou: io.open retornou nil para ${this.snapshotPath}`);
    }
    return { path: this.snapshotPath, bytes, keyCount, keys };
  }

  /** Mata o processo SEM fluxo normal — usado em testes de resiliência (RNF-04). */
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
   * RF-13 (M1): executa script com suporte a sub-chamadas ao host.
   * Yield Lua => sentinela REQ => handler TS => resume com o resultado.
   * Deadline único cobre todos os estágios; abort mata o subprocesso.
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
    if (this.killedByUser) throw new Error("sessão encerrada explicitamente");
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
      return Promise.resolve({ ok: false, error: "subprocesso morto", output: "" });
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
        // RNF-02: loop infinito => SIGKILL; próxima chamada respawna (RNF-04)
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

      // RF-09: abort durante o turno mata o subprocesso imediatamente (RNF-05 <1s)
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

          // modo interativo ecoa o input (prompt colado: "> <linha>");
          // normaliza prefixos de prompt SÓ na comparação de eco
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
