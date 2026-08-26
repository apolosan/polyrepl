import * as fs from "node:fs";

// RF-08: resolução do interpretador Lua mais recente estável disponível.
// A precedência é decisão de design da tool (extender a lista quando nova versão estável surgir).
// DECISÃO DO USUÁRIO (2026-08-26): SEM rep.lua/luarepl — interpretador puro em modo REPL
// (stdin line-based); o preamble da sessão substitui o rcfile do luarepl.
export const INTERPRETER_PRIORITY = [
  "lua5.5",
  "lua5.4",
  "lua5.3",
  "lua5.2",
  "lua5.1",
  "lua",
] as const;

function existsInPath(bin: string): boolean {
  if (bin.includes("/")) return fs.existsSync(bin);
  const pathDirs = (process.env.PATH ?? "").split(":").filter(Boolean);
  return pathDirs.some((dir) => {
    try {
      fs.accessSync(`${dir}/${bin}`, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

type ProbeFn = () => Promise<Record<string, boolean>>;

async function defaultProbe(): Promise<Record<string, boolean>> {
  const result: Record<string, boolean> = {};
  for (const bin of INTERPRETER_PRIORITY) {
    result[bin] = existsInPath(bin);
  }
  return result;
}

export interface InterpreterChoice {
  /** Binário resolvido (caminho ou nome no PATH). */
  bin: string;
}

export async function discoverInterpreter(opts: {
  envLua?: string;
  probe?: ProbeFn;
} = {}): Promise<InterpreterChoice> {
  if (opts.envLua) {
    return { bin: opts.envLua };
  }
  const available = await (opts.probe?.() ?? defaultProbe());
  for (const bin of INTERPRETER_PRIORITY) {
    if (available[bin]) return { bin };
  }
  throw new Error(
    "RF-08: nenhum interpretador Lua encontrado (procurei: " +
      INTERPRETER_PRIORITY.join(", ") +
      "). Instale o Lua 5.x mais recente estável disponível.",
  );
}
