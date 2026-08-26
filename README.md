# luarepl

Extension pi coding agent que define a tool `luarepl` como ambiente **exclusivo** de execução de ações do agente — REPL Lua persistente com contexto-como-variável (RLM), print-gating e memória ativa.

## Instalação

```bash
bun install
bun run build
pi install .
```

## Uso pela LLM

```
luarepl({ code: "AGENT_STATE.total = 41", timeout_ms?: 60000 })
```

- Estado entre turnos: tabela global `AGENT_STATE` (snapshot automático em `.agent/snapshots/`).
- Só `print`/`io.write`/`return` entram na janela de contexto (print-gating).
- Output truncado em 50KB/2000 linhas; versão completa em `.agent/last-full-output.log`.
- Journal por turno em `.agent/events.log`; envelope auditável `[ENV]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END]`.

## Interpretador Lua

Executa o interpretador Lua **puro** em modo interativo (`-i`) — sem rep.lua/luarepl (decisão do usuário, 2026-08-26). Resolução automática da versão mais recente estável: `lua5.5 → lua5.4 → lua5.3 → lua5.2 → lua5.1 → lua`. Override: env `LUAREPL_LUA=/caminho/para/lua`.

## Desenvolvimento

| Comando | Ação |
|---|---|
| `bun run test` | suíte vitest (unit + integration, spawn real) |
| `bunx tsc --noEmit` | lint |
| `bun run build` | build para `dist/` |
| `bunx pi -e ./dist/index.js --print "..."` | smoke |

Requisitos rastreáveis: [`tests/REQUIREMENTS.md`](tests/REQUIREMENTS.md). Diretrizes do projeto: [`AGENTS.md`](AGENTS.md).

## Versionamento

Repo colocado (`jj git init --colocate`). Agente usa **jj** exclusivamente; `git` é ferramenta do usuário.
