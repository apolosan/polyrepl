# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e [SemVer 2.0.0](https://semver.org/).

## [0.3.0] — 2026-08-26

### Added (MINOR)
- **Núcleo RLM sub-LLM (S0/M1)**: `llm_query`/`llm_query_batched` via fachada pública `ctx.modelRegistry` do host — zero import de `pi-ai`; `FakeBackend` injetável (RNF-14).
  - Depth cap verificado antes da rede (RF-15/RNF-10, `RLM_DEPTH_EXCEEDED`); budget por turno de subcalls/tokens com reset (RF-16/RNF-17, `BUDGET_EXCEEDED`).
  - Journal `sub_llm_start/end/error` com subcall_id/duração/tokens (RF-26); redator determinístico de segredos `sk-*`/`Bearer` default-on (RNF-12); falha de registry propaga tipada sem matar a sessão (RNF-16/S0).
- **M2**: chunking programático (`src/rlm/chunking.ts`) + compilação JIT de snippets (`src/rlm/jit.ts`).
- **M3**: memory-store local (`src/rlm/memory-store.ts`).
- **M4**: telemetria de janela real com slope/ETA (RF-27); notes em markdown com frontmatter (RF-21); compactação transacional de eras — ratio ≥10x, falha preserva working set (RF-20/RNF-18).
- **M7**: reflexion lite — convergência, max_iters, journal por iteração (RF-22).
- **M8**: resiliência — circuit breaker CLOSED/OPEN/HALF_OPEN + timeout adaptativo p50×1.5 clampado (RF-23/RF-24).
- **M9**: progresso com throttle >2s (~1 ev/s, payload intacto) (RF-25).
- **M12**: bench OOLONG-lite (`bench/oolong-lite.bench.ts`).
- Comando `/luarepl extensions activate|deactivate` (RF-28/RF-29/RF-30): toggle de tools de OUTRAS extensions/MCP com anti-lockout (tool `luarepl` protegida), idempotente e stateless (deriva de getAllTools/getActiveTools).

### Fixed
- `LUAREPL_VERSION` alinhada ao manifesto: envelope `[ENV]` reportava `0.1.0` com `package.json` em `0.2.0` — ambos agora em `0.3.0`.

### Infra
- Suíte ampliada para ~132 testes (unit + integration + e2e), rastreáveis a RF-01..RF-30 / RNF-01..RNF-18 em `tests/REQUIREMENTS.md`.
- Docs de planejamento: `docs/IMPROVEMENTS_REPORT.md`, `docs/IMPROVEMENTS_PLAN.md`, `docs/PENDENCIES.md`.
- Fase pré-1.0 (SemVer regra 7): API pública ainda não declarada estável; breaking changes futuros viram MINOR até 1.0.0.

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
