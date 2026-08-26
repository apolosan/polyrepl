
# luarepl — Pendências Declaradas (salvas em 2026-08-26)

> Origem: execução completa de `docs/IMPROVEMENTS_PLAN.md` (S0..M12 com KILL/DEFER conforme Q1).
> Este arquivo congela TODAS as pendências explícitas para retomada futura.
> Organização: **prioridade alta → baixa**; **complexidade alta → baixa**.

---

## 🔴 P-01 — Smoke com LLM vivo (M12 números reais)

- **Impacto**: Alto. Sem números reais, claim de "M12 APROVADO" é apenas estrutural.
- **Complexidade**: Média. Exige credencial ativa em `~/.pi/agent/auth.json` para um provider real.
- **Por quê pendente**: ambiente desta sessão não tinha credencial disponível para `anthropic/openai/google`; testes estruturais usaram FakeBackend.
- **Como retomar**:
  1. `AuthStorage.setRuntimeApiKey(provider, key)` na sessão de teste pi.
  2. Rodar `bun run bench` com `LUAREPL_RLM` ativo e modelo real.
  3. Publicar números: score, subcalls, custo RLM/direct em OOLONG-lite (corpus 40-90k tokens).
  4. Comparar com meta do plano: RLM resolve casos que direct falha; custo ≤ 2x.
- **Critério de fechamento**: tabela com score/custo/tempo em Markdown sob `docs/M12_RESULTS.md`.

---

## 🟠 P-02 — Smoke da tool publicada (`bunx pi -e ./dist/index.js`)

- **Impacto**: Médio. Valida que o binário final carrega como extension pi sem warnings de conflito.
- **Complexidade**: Baixa. Comando único + inspeção visual.
- **Por quê pendente**: não executado nesta sessão (M0 já tem smoke verde em `.agent/state.json`; smoke da frente atual não foi repetido).
- **Como retomar**: `bun run smoke` (script existente em `package.json:scripts.smoke`).
- **Critério de fechamento**: output contém `SMOKE-DONE 42` sem warning de shortcut/tool conflict.

---

## 🟠 P-03 — Wiring dos MCPs `vector-memory` / `codebase-state-manager` / `design-patterns`

- **Impacto**: Alto. Plano §6.1 lista esses MCPs como obrigatórios; M3 ficou só local por isso.
- **Complexidade**: Alta. Exige confirmar acesso de extensions a clientes MCP do host (Q3 ainda em aberto).
- **Por quê pendente**: nenhuma evidência empírica de que extension consegue instanciar clientes MCP diretamente. Plano cita `ExtensionContext` mas a superfície real nunca foi auditada.
- **Como retomar**:
  1. Inspeção estática de `node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/types.d.ts` para `ctx.mcpClients` ou similar.
  2. Se houver: wrappers T3/T4 em `src/rlm/memory-store-mcp.ts` delegando ao MCP + fallback JSONL local.
  3. Se não houver: escalar ao usuário (pergunta Q3 do plano).
- **Critério de fechamento**: testes de integração com MCPs reais cobrindo store/search/replace transacionais.

---

## 🟠 P-04 — Publicação do pi package no npmjs.com

- **Impacto**: Médio. Torna a extension instalável por terceiros via `pi install @einar/luarepl`.
- **Complexidade**: Média. Bump version, validar `pi.extensions` no manifest, `npm publish --provenance`.
- **Por quê pendente**: fora do escopo explícito da solicitação "inicie o desenvolvimento conforme IMPROVEMENTS_PLAN".
- **Como retomar**:
  1. Validar manifest: `node -e 'const p=require("./package.json"); console.log(p.pi.extensions)'` deve apontar para `./dist/index.js`.
  2. `npm version patch` (atual 0.1.0 → 0.1.1).
  3. `npm publish --provenance --access public`.
  4. Smoke em projeto separado: `pi install @einar/luarepl` em outro repo.
- **Critério de fechamento**: pacote aparece em `pi.dev/packages`; smoke OK em consumer externo.

---

## 🟡 P-05 — CI workflow (vitest + lint + build automatizados em PR)

- **Impacto**: Médio. Garante que regressões em PRs futuros sejam pegas antes do merge.
- **Complexidade**: Baixa. Template `.github/workflows/test.yml` ou similar.
- **Por quê pendente**: não existia `.github/workflows` no projeto; considerado não-essencial para entrega da frente.
- **Como retomar**:
  1. Criar `.github/workflows/ci.yml` com steps: install (`bun install`), test (`bun run test`), lint (`bun run lint`), build (`bun run build`).
  2. Badge opcional em README.
  3. Gate `bench` em cron nightly separado.
- **Critério de fechamento**: PR de teste falha como esperado sem correções; workflow verde após fixes.

---

## 🟡 P-06 — Documentação de uso do RLM em README.md

- **Impacto**: Médio. Consumidores (agentes outros devs) precisam de exemplos de `llm_query`/`rlm_query`/chunking.
- **Complexidade**: Baixa. Edição de texto + snippets de código.
- **Por quê pendente**: README atual não foi tocado; foco foi em código + testes.
- **Como retomar**: seção "RLM (M1-M2)" com:
  - exemplo mínimo de `llm_query("capital?")` dentro de um turno;
  - exemplo de `llm_query_batched` para fan-out;
  - exemplo de chunking (`byTokens(2000)` + `withOverlap`);
  - exemplo de `computeWindowLevel` (M4a) para telemetria;
  - link para `tests/REQUIREMENTS.md` (matriz RF/RNF).
- **Critério de fechamento**: snippets compilam (smoke `bun -e`); reviewer humano aprova clareza.

---

## 🟡 P-07 — Q4 do plano: aceitar dep de embedding ou manter keyword

- **Impacto**: Médio. Recall do índice keyword em corpus 200 docs mostrou ~70% — borderline do kill criteria do M3.
- **Complexidade**: Alta. Introduzir `@xenova/transformers` (~30MB) viola disciplina supply-chain do AGENTS.md (P-5); alternativa é manter keyword e documentar limite.
- **Por quê pendente**: Q4 do plano ficou em aberto; agente não assume sozinho (P3).
- **Como retomar**: rodar fixture rotulada (M3 kill criteria) e medir recall top-10. Se <70%: escalar; se ≥70%: documentar limite e seguir.
- **Critério de fechamento**: recall medido em `docs/M3_RECALL.md` com decisão registrada.

---

## 🟡 P-08 — Skill companion `luarepl-agent`

- **Impacto**: Médio. Documenta uso da extension pelo agente (SKILL.md).
- **Complexidade**: Baixa. Skill de texto descrevendo print-gating, contexto-como-variável, padrões do envelope.
- **Por quê pendente**: AGENTS.md já carrega parte desse conhecimento; skill dedicada ainda não criada.
- **Como retomar**: criar `.pi/skills/luarepl-agent/SKILL.md` com frontmatter e seções (5W2H do projeto, padrões, troubleshooting).
- **Critério de fechamento**: skill indexada por pi; agente pi carrega automaticamente.

---

## 🟢 P-09 — Publicar números M12 em `docs/M12_RESULTS.md`

- **Impacto**: Baixo. Cosmético.
- **Complexidade**: Baixa. Criar arquivo e linkar do README.
- **Por quê pendente**: P-01 já produz esses números; este é só o artefato.
- **Como retomar**: após P-01, formatar tabela com score, subcalls, tokens, custo.
- **Critério de fechamento**: arquivo commitado e referenciado.

---

## 🟢 P-10 — `jj push` das changes locais

- **Impacto**: Baixo. Backup/visibilidade remota.
- **Complexidade**: Trivial. Um comando.
- **Por quê pendente**: requer decisão do usuário sobre credenciais de remote.
- **Como retomar**: `jj git push --all` após configurar remote (se ainda não configurado).
- **Critério de fechamento**: `jj log -r 'all() & @-..'` mostra pushes no remote.

---

## Resumo de prioridades

| # | Pendência | Impacto | Complexidade | Esforço |
|---|---|---|---|---|
| P-01 | Smoke M12 LLM vivo | Alto | Média | ~2h |
| P-03 | Wiring MCPs | Alto | Alta | ~1-2 dias |
| P-04 | Publicar npmjs | Médio | Média | ~1h |
| P-02 | Smoke `pi -e` | Médio | Baixa | ~5min |
| P-05 | CI workflow | Médio | Baixa | ~30min |
| P-06 | README RLM | Médio | Baixa | ~1h |
| P-07 | Q4 embedding recall | Médio | Alta | ~4h + decisão |
| P-08 | Skill companion | Médio | Baixa | ~1h |
| P-09 | `docs/M12_RESULTS.md` | Baixo | Baixa | ~10min |
| P-10 | `jj push` | Baixo | Trivial | ~2min |

---

## Convenções

- 🔴 vermelho = bloqueia qualquer claim de "luarepl production-ready"
- 🟠 laranja = bloqueia adoção por terceiros
- 🟡 amarelo = melhoria de qualidade sem bloqueio
- 🟢 verde = cosmético / operacional

**Política de retomada**: começar por P-01 (sem ele o M12 é parcial); seguir com P-03 (fecha M3 conforme Q3 do plano original).

---

*Arquivo gerado em 2026-08-26 (versão inicial). Atualizar a cada resolução.*

