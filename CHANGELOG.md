# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e [SemVer 2.0.0](https://semver.org/).

## [0.2.0] — 2026-08-26

### Added (MINOR)
- Tool `luarepl`: ambiente exclusivo de execução do agente — REPL Lua persistente com contexto-como-variável (RLM), print-gating e memória ativa.
  - Estado `AGENT_STATE` entre turnos com snapshot/restore Memento (`.agent/snapshots/`).
  - Protocolo sentinel-nonce próprio; retornos hex-encoded; eco de input descartado.
  - Truncamento 50KB/2000 linhas com arquivo completo em `.agent/last-full-output.log`.
  - Journal episódico append-only (`.agent/events.log`) + envelope auditável `[ENV]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END]`.
  - Timeout SIGKILL configurável (`timeout_ms`, padrão 60s); re-spawn automático com restore.
- Resolução automática do interpretador Lua mais recente estável (lua5.5→…→lua); override `LUAREPL_LUA`.
- Cancelamento cooperativo via `AbortSignal` (RF-09/RNF-05): turno interrompido <1s; pré-abortado falha sem spawn.
- Camada E2E via SDK real (`createAgentSession`): luarepl ativa com built-ins desabilitados (`noTools:"builtin"`).
- Suíte TDD: 54 testes (unit + integration + e2e), rastreáveis a RF-01..09 / RNF-01..06 em `tests/REQUIREMENTS.md`.
- Cobertura v8: global 94%, `src/tools/**` 94,2% (meta ≥90%), `src/repl/**` ~95%.
- Licença MIT (LICENSE).
- COMANDO `/luarepl builtin activate|deactivate` (RF-10/RF-11): toggle das tools built-in do pi — distinto da TOOL `luarepl`. Idempotente, sem estado em closure.
- RF-12: builtins DESATIVADOS POR PADRÃO — aplicado no session_start + guard por turno (invariante de uso).

### Changed
- **Runtime**: interpretador Lua **puro** em modo `-i` — rep.lua/luarepl (luarocks) removidos como dependência de runtime (decisão do usuário, 2026-08-26).
- AGENTS.md rev 1.2.0 refletindo o novo runtime e troubleshooting correspondente.

### Infra
- Marco **M0** atingido: tool registrada no pi (v0.84.3) + smoke real verde (`SMOKE-DONE 42`); exceção BOOTSTRAP expirada.
- Repo versionado via jj colocado (git exclusivo do usuário).

## [0.1.0] — 2026-08-26

- Versão inicial declarada no manifesto (greenfield; sem código da extension).
