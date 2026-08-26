# luarepl — Relatório de Análise: RLM, Otimização e Melhorias Futuras

> **Versão do projeto analisado**: luarepl v0.2.0 (M0 atingido em 2026-08-26)
> **Runtime**: interpretador Lua puro em modo `-i` (`lua5.5 -i`), sem `rep.lua`
> **Escopo**: fundação M0 concluída (45/45 testes verdes, smoke real verde);
> este relatório avalia (1) o que já é "RLM" por design, (2) o que ainda falta
> para fechar o paradigma do paper, (3) quais técnicas adicionais adotar.

---

## 1. TL;DR

- **luarepl NÃO está otimizado nem é "melhor que agente tradicional" ainda.**
  M0 entrega a **fundação** que viabiliza RLM (REPL persistente, contexto
  como variável `AGENT_STATE`, print-gating, snapshot/restore, journal,
  envelope auditável). Falta o **núcleo** do RLM: chamadas recursivas de
  sub-LLM (Programmatic Tool-Calling) sobre fatias do contexto.
- **Vs agente tradicional**: já vence em 3 eixos — (a) zero context rot nas
  variáveis Lua, (b) estado persistente entre turnos, (c) truncamento
  determinístico com trilha em disco. Perde em (d) capacidade real de
  decomposição programática sobre contexto longo (paper RLM mostra
  >114% ganho no OOLONG).
- **Prioridades (M1→M4)**: sub-LLM PTC → chunking/strategies → memory tiers
  completos (semantic + codebase) → compaction + structured notes.

---

## 2. O que é RLM e como o luarepl se enquadra

### 2.1 Definição canônica (Zhang et al., 2026 — arXiv:2512.24601)

> "Recursive Language Models (RLMs) are a task-agnostic inference paradigm for
> language models to handle near-infinite length contexts by enabling the LM
> to programmatically examine, decompose, and recursively call itself over its
> input."

Dois design choices irredutíveis:

1. **Contexto como variável** em ambiente REPL (Python notebook no paper;
   Lua REPL puro no luarepl). O root LM nunca vê o contexto inteiro — só
   faz `peek`, `grep`, `partition`, `map` sobre ele.
2. **Sub-LM calls como funções em código** (Programmatic Tool-Calling).
   O root LM escreve código que invoca sub-LMs sobre fatias; resultados
   voltam como valores no REPL.

### 2.2 Estado atual do luarepl (M0)

| Camada RLM                              | Estado | Evidência |
|----------------------------------------|--------|-----------|
| Contexto-como-variável em REPL         | ✅     | `AGENT_STATE` global, scripts Lua arbitrários |
| REPL persistente entre turnos          | ✅     | `src/repl/session.ts:11381B` — `LuaReplSession` |
| Snapshot/restore entre processos       | ✅     | RF-03, `session.ts` — `persistSnapshot` |
| Print-gating com sentinel único        | ✅     | `src/repl/protocol.ts` — `<<LUAREPL:<nonce>:OK>>` |
| Truncamento head 50KB/2000 linhas      | ✅     | RF-04, `src/tools/format.ts` |
| Journal append-only por turno          | ✅     | RF-05, `src/repl/journal.ts` |
| Envelope auditável `[ENV]..[END]`      | ✅     | RF-06, `src/repl/envelope.ts` |
| Cancelamento via `AbortSignal`         | ✅     | RF-09, `src/tools/luarepl.ts:L59` |
| Desativação de builtins do host        | ✅     | RF-10/11/12, `src/tools/builtin-toggle.ts` |
| **Sub-LLM call (PTC) sobre contexto**  | ❌     | 0 hits em src (`sub-llm`, `sub_llm`, `subLLM`, `PTC`) |
| **Chunking/strategies module**         | ❌     | ausente |
| **Decomposição recursiva explícita**   | ❌     | 1 hit genérico em src |
| **Sub-RLM (recursão depth>1)**         | ❌     | não implementado |
| **Memory tiers (semantic + codebase)** | ❌     | só T1 (REPL) + T2 (journal); T3/T4 delegados a MCP externo |
| **Embeddings / retrieval semântico**   | ❌     | não no core (MCP `vector-memory` cobre via host) |
| **Compaction de contexto**             | ❌     | não implementado |
| **Structured notes / scratchpad**      | <<WIP>>     | não formalizado |
| **Streaming output**                   | ❌     | coleta síncrona |
| **Circuit breaker / retry adaptativo** | ❌     | só timeout fixo |
| **Adaptive timeout**                   | ❌     | configurável manualmente; sem heurística |

**Resumo**: fundação 10/18. Núcleo RLM 0/5. Memória estendida 0/4. Robustez 1/3.

---

## 3. luarepl vs agente IA tradicional

### 3.1 Onde luarepl já vence (sem sub-LLM)

| Eixo | Agente tradicional (CLI/SDK) | luarepl M0 |
|------|-------------------------------|------------|
| Context rot em prompts longos | Degrada após ~30-50 tool calls | Variáveis Lua isoladas do contexto; LLM só vê `print()` |
| Estado entre turnos | Inexistente ou serializado ad-hoc | `AGENT_STATE` com snapshot Memento atômico |
| Truncamento de output | `head -c 50000` ou heurística | 50KB/2000L + head/tail + arquivo completo em `.agent/` |
| Auditoria por turno | Logs de tool calls sem envelope canônico | `[ENV]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END]` |
| Reproducibilidade | Difícil (estado em memória) | Snapshot serializável + replay de journal |
| Segurança built-ins | Sem mecanismo de toggle | `deactivateBuiltins` por guarda em todo turno (RF-12) |
| Custo por turno | Acumula tokens no histórico | Truncado por print-gating; tokens = só `print()` |

### 3.2 Onde luarepl AINDA PERDE (e o paper mostra que vale o investimento)

| Capacidade | Paper RLM (Zhang 2026) | luarepl hoje |
|-----------|------------------------|---------------|
| Processar 10M+ tokens de contexto | Trivial — REPL lê arquivo lazy | Impossível sem sub-LM (REPL aceita mas LLM não decompõe) |
| Ganho OOLONG 132k | RLM(GPT-5-mini) > GPT-5 em **114%** | n/a |
| Ganho OOLONG 263k | RLM > GPT-5 em **49%** | n/a |
| BrowseComp-Plus 1000 docs | RLM(GPT-5) perfeito, custo escala linear | n/a |
| Padrões emergentes (peek/grep/partition+map/summarize) | Implementados pelo próprio LM em código | Não há LM dentro do REPL |

**Conclusão**: luarepl tem o **substrato certo** (variáveis, REPL persistente,
truncamento) mas falta o **motor** (sub-LM como função em código).

---

## 4. Técnicas a acrescentar (Roadmap)

### 4.1 M1 — Sub-LLM PTC (núcleo RLM) — PRIORIDADE MÁXIMA

**O que**: tool interna `llm_query(prompt, context, opts)` invocável de dentro
do REPL. Contexto é passado como **referência a variável Lua** (string grande),
não como literal — preserva o invariante "contexto como variável" do paper.

**API proposta (Lua-side)**:

```lua
-- chamada simples
local resp = llm_query("Resuma este trecho", ctx_chunk_42)

-- batch paralela (max_concurrent)
local summaries = llm_query_batched({
  {"Resuma", ctx_chunk_42},
  {"Resuma", ctx_chunk_43},
  {"Resuma", ctx_chunk_44},
}, { max_concurrent = 4, depth = 1 })

-- recursão (depth=2; chamada explícita)
local sub_rlm = rlm_query(query, sliced_ctx, { depth = 2 })
```

**No host (TS)**:
- `src/rlm/llm_query.ts` — wrapper sobre `pi-ai` `complete()`.
- Limite de profundidade (default `max_depth=1` como no paper; configurável).
- Limite de fan-out (default `max_concurrent=4`).
- Batching paralelo via `Promise.allSettled`.

**RF novos**: RF-20..RF-24 (sub-LLM sync/async, batch, recursão, limites).

### 4.2 M2 — Chunking/Strategies

**O que**: módulo `src/rlm/chunking/` com strategies intercambiáveis (Strategy
pattern do catálogo GOF).

| Strategy | Caso de uso |
|----------|-------------|
| `chunk_by_lines(n)` | Texto estruturado (logs, código) |
| `chunk_by_tokens(n, model)` | Texto natural; usa tiktoken-like counter |
| `chunk_by_separator(sep)` | Markdown/JSON com cabeçalhos |
| `chunk_by_regex(pattern)` | "Pergunta+linha" estilo OOLONG |
| `chunk_overlap(n, base)` | Preserva continuidade entre chunks |
| `peek(slice)` | Lê só N chars (sub-LM decide se quer mais) |
| `grep(pattern)` | Reduz search space sem semantic retriever |
| `partition(separator)` | Split em N partes para map |

Implementação Lua-pura (sem dependência nativa), com wrappers TS para
heurísticas que precisem do modelo.

**RNF**: deterministic chunking (mesmo input → mesmas fronteiras) salvo
sobreposição aleatória explícita.

### 4.3 M3 — Memory tiers completos

Já temos T1 (variáveis) e T2 (journal). Faltam:

| Tier | Implementação proposta | Status |
|------|------------------------|--------|
| **T3 Semântica** | Wrapper Lua sobre MCP `vector-memory` (search/store/update) | não iniciado |
| **T4 Codebase** | Wrapper Lua sobre MCP `codebase-state-manager` | não iniciado |
| **T0 Working** | Print-gating já garante | ✅ |

API Lua:

```lua
-- T3
memory.store("RF-03 Memento: snapshot serializa AGENT_STATE", {tags={"decision","m0"}})
local hits = memory.search("como persistimos estado", {limit=5, intent="continuity"})

-- T4
state.save({scope="luarepl", prompt="M1 sub-LLM PTC"})
state.load()  -- restore snapshot anterior
```

### 4.4 M4 — Compaction + Structured notes

Do paper Anthropic (effective context engineering) — citação direta:

> "Compaction is the practice of taking a conversation nearing the context
> window limit, summarizing its contents, and reinitiating a new context
> window with the summary."

> "Structured note-taking, or agentic memory, is a technique where the agent
> regularly writes notes persisted to memory outside of the context window."

**Implementação**:
- `src/rlm/compaction.ts` — detecta `AGENT_STATE._meta.estimated_tokens >
  threshold` (heurística: 4 chars/token); invoca sub-LLM para resumir;
  cria nova "era" de estado; arquiva era anterior.
- `src/rlm/notes.ts` — helpers `note.write()`, `note.read()` que serializam
  para `.agent/notes/` em append-only; LLM decide o que anotar.
- Trigger automático em `[OUTPUT]` quando tamanho passa de N tokens.

### 4.5 M5 — Just-in-time retrieval + Progressive disclosure

Anthropic: "agents maintain lightweight identifiers and use these references
to dynamically load data into context at runtime using tools".

No luarepl, isso é parcialmente nativo (REPL lê arquivo a qualquer momento),
mas falta a heurística "o que carregar". Implementar:

- `src/rlm/jit_retrieve.ts` — dado `file_path`, retorna apenas
  `peek_size` inicial + assinatura estrutural (linhas, símbolos). Sub-LM
  decide se quer `load_full()`.
- Progressive disclosure via `glob`/`grep` do REPL já funciona; falta
  padronizar como "API RLM".

### 4.6 M6 — Sub-agent decomposition (mapa + reduce)

Paper Anthropic sobre sub-agents:

> "Specialized sub-agents can handle focused tasks with clean context windows.
> The main agent coordinates with a high-level plan while subagents perform
> deep technical work. Each subagent might explore extensively, using tens of
> thousands of tokens or more, but returns only a condensed, distilled
> summary (often 1,000-2,000 tokens)."

No luarepl M0, o "main agent" é o próprio LLM no host. Falta a parte de
**sub-agent explícito** com contexto isolado. Implementar:

- `src/rlm/subagent.ts` — spawna sub-REPL isolado (mesmo `lua -i` mas com
  `AGENT_STATE` segregado por namespace) + sub-LLM budget.
- Retorno: `summary` de 1-2k tokens (configurável).
- Tracing: cada sub-agent tem `subagent_id` registrado no journal T2.

### 4.7 M7 — Self-reflection / critique loop (Reflexion)

Técnica clássica (Shinn et al. 2023, ainda state-of-art em 2026):

```
loop:
  tentativa = llm_query(task, context)
  crítica   = llm_query("Avalie: "..tentativa, rubric)
  if crítica.satisfies: break
  context += crítica.feedback
```

**Implementação**: helper Lua `rlm_reflect(task, ctx, rubric, max_iters)`.
Integra com T2 (journal) para auditoria de iterações. RNF: `max_iters` default 3.

### 4.8 M8 — Adaptive timeout + circuit breaker

Hoje: timeout fixo (default 60s, min 100ms). Falta:

- **Adaptive timeout**: baseado em duração histórica de scripts similares
  (`AGENT_STATE._meta.timeout_p50`) × fator 1.5.
- **Circuit breaker**: se N turnos seguidos falham com timeout, recuar e
  escalar. Implementação Memento: `AGENT_STATE.cb = { failures, open_until }`.
- **Retry com backoff**: para falhas transientes (subprocess crashed antes
  de qualquer output). Já temos respawn automático (RF-04); falta política
  de retry.

### 4.9 M9 — Streaming + parallel sub-calls

Hoje: output coletado síncrono. Para contextos grandes com map-reduce,
streaming reduz latência percebida.

- `src/rlm/stream.ts` — wrapper sobre stream de `complete()`; chunks
  emitidos via `io.write` incremental no REPL.
- `llm_query_batched(...)` com fan-out paralelo (já em M1).

### 4.10 M10 — Tree/Graph of Thoughts strategies

Para tarefas de raciocínio multi-caminho (não só context-heavy):

- `src/rlm/tot.ts` — expansion tree de soluções candidatas, avaliadas
  por sub-LM, podadas por threshold.
- Pattern GOF: **Composite** (nó = pensamento) + **Visitor** (avaliação).
- Ativação por heurística: quando `task_type == "reasoning_multi_path"`.

### 4.11 M11 — Embeddings / semantic retrieval (opcional)

Hoje delegado a MCP `vector-memory`. Se quisermos **prime-class**:
- `src/rlm/embed.ts` — embedding local (e.g. `@xenova/transformers` para
  modelos pequenos) ou remote API.
- Chunk → embed → store → retrieve top-k.
- Útil quando MCP indisponível (fallback local).

---

## 5. Métricas e critérios de sucesso

### 5.1 RNF novos propostos

| ID | Métrica | Meta |
|----|---------|------|
| RNF-10 | Latência sub-LLM (P50) | < 2s para sub-call simples |
| RNF-11 | Fan-out máximo efetivo | ≥ 8 paralelas sem degradação |
| RNF-12 | Token economy | RLM consome ≤ 1.5× do modelo-base em tarefa equivalente |
| RNF-13 | Profundidade de recursão | até depth=2 (paper: depth=1 suficiente p/ maioria) |
| RNF-14 | Compaction ratio | ≥ 10× (10k tokens → 1k sumário) preservando factos críticos |
| RNF-15 | Memory tier latency (T3 search) | < 200ms para k=5 |
| RNF-16 | Circuit breaker recovery | respawn < 5s após open |
| RNF-17 | Streaming first-byte | < 300ms após prompt |

### 5.2 Benchmarks-alvo para validar o "M1 done"

Adaptar suíte interna com base no paper RLM:

- **OOLONG-lite** (versão reduzida, ~100 queries, contexto 50-100k tokens)
  → meta: RLM(luarepl) ≥ baseline direct-call em ≥30%.
- **BrowseComp-lite** (~50 queries, ~500 docs por query) → meta: ≥ baseline.
- **LoCoDiff-lite** (git diff tracking longo) → meta: ≥80% em históricos ≤ 50k tokens.
- **Internal: stress test de profundidade** (recursão depth=2 sobre tarefa
  sintética) → meta: terminação em ≤ 5 iterações com ≥90% acurácia.

### 5.3 Critério de "melhor que agente tradicional"

Definido operacionalmente: para uma tarefa de long-context (>100k tokens),
RLM(luarepl) deve:
1. Resolver tarefa que direct-call falha (context rot).
2. Custar ≤ 2× em tokens (aceitável pelo ganho).
3. Terminar em ≤ N× tempo direto (com paralelização).

---

## 6. Riscos e mitigações

| Risco | Probabilidade | Impacto | Mitigação |
|-------|---------------|---------|-----------|
| Custo de API explode (fan-out sem limite) | Alta | Alto | RNF obrigatório `max_concurrent=4`, `max_depth=1` default; logs em T2 |
| Recursão infinita / loop de sub-LM | Média | Alto | `max_depth` hard cap; circuit breaker detecta ciclos |
| Sub-LM alucina em chunk pequeno | Média | Médio | Reflexion (M7) + temperature baixa (0.2) por padrão |
| Snapshot cresce demais | Baixa | Médio | Cap em `_G` antes de dump; purgar funções/userdata (já faz, RF-03) |
| MCP `vector-memory` indisponível | Baixa | Médio | Fallback local em `.agent/memory/` (FTS5) já previsto em AGENTS.md §6.4 |
| Dependência de modelo (precisa de LM capaz) | Alta | Alto | Documentar limites; suportar modelos locais via vLLM (paper RLM recomenda) |
| Sub-LM bypassa print-gating e enche contexto | Média | Alto | Sub-LLM roda em REPL **isolado** (M6); só `summary` retorna ao root |
| Secrets em logs de sub-LLM | Baixa | Alto | RNF-02 já cobre para `AGENT_STATE`; estender para `sub_llm_io.log` |

---

## 7. Roadmap priorizado

| Marco | Escopo | Dependência | Esforço | Valor |
|-------|--------|-------------|---------|-------|
| **M0** ✅ | Fundação REPL + persistência | — | feito | alto |
| **M1** | Sub-LLM PTC (`llm_query`, `llm_query_batched`) | M0 | 2-3 sem | **crítico** |
| **M2** | Chunking strategies | M1 | 1-2 sem | alto |
| **M3** | Memory tiers T3/T4 wrappers | M0 | 1 sem | médio |
| **M4** | Compaction + structured notes | M1 | 1-2 sem | alto |
| **M5** | JIT retrieval + progressive disclosure | M2 | 1 sem | médio |
| **M6** | Sub-agent decomposition | M1, M2 | 2 sem | alto |
| **M7** | Self-reflection loop | M1 | 1 sem | médio |
| **M8** | Adaptive timeout + circuit breaker | M0 | 1 sem | médio |
| **M9** | Streaming output | M1 | 1 sem | baixo |
| **M10** | Tree-of-thoughts strategies | M2, M7 | 2 sem | médio |
| **M11** | Embeddings locais (fallback) | M3 | 2 sem | baixo |
| **M12** | Benchmarks OOLONG/BrowseComp-lite | M1, M2 | 2 sem | **validação** |

**Sequência ótima**: M1 → M2 → M4 → M6 → M8 → M12 (validação) → demais.

---

## 8. Conclusão executiva

luarepl M0 entrega um **substrato RLM correto** (REPL persistente, contexto
como variável, truncamento determinístico, auditoria) mas **não é ainda um
RLM funcional** no sentido do paper — falta a peça que move o ponteiro:
chamadas recursivas de sub-LM como funções em código.

**Recomendação**: priorizar M1 (sub-LLM PTC) imediatamente. É o único marco
que transforma luarepl de "infraestrutura de execução" em "agente RLM". M2-M4
fazem o sistema escalar e ficar production-grade. M5-M11 são otimizações
incrementais que podem ser adiadas até ter benchmark concreto (M12) mostrando
onde está o gargalo.

A fundação já feita é uma vantagem competitiva real — reimplementar REPL
persistente + Memento + sentinel + print-gating + journal é ~3-4 semanas
de trabalho que já está pronto e validado com 45 testes verdes.

---

## Anexo A — Arquivos do projeto analisados

- `package.json` (1196B) — `"pi": { "extensions": ["./dist/index.js"] }`
- `README.md` (1570B)
- `AGENTS.md` (36752B) — diretrizes soberanas
- `tests/REQUIREMENTS.md` (4501B) — RF-01..RF-12, RNF-01..RNF-06
- `src/index.ts` (1213B)
- `src/tools/luarepl.ts` (5822B) — tool definition, AbortSignal, builtin guard
- `src/tools/format.ts` (2079B) — truncation 50KB/2000L
- `src/tools/builtin-toggle.ts` (3190B) — RF-10/11/12
- `src/repl/session.ts` (11381B) — LuaReplSession, snapshot
- `src/repl/protocol.ts` (1878B) — sentinel, stripReplNoise
- `src/repl/turnchunk.ts` (1385B) — quoteLuaString, buildTurnChunk
- `src/repl/envelope.ts` (1141B) — buildEnvelope
- `src/repl/journal.ts` (802B) — appendEvent
- `src/repl/interpreter.ts` (1754B) — discoverInterpreter (lua5.5→lua5.1)

Testes (45 verdes, ~4.7s):
- `tests/unit/{format,envelope,protocol,turnchunk,builtin-toggle,interpreter}.test.ts`
- `tests/integration/{session,tool,cancel,registration}.test.ts`
- `tests/e2e/sdk-session.test.ts`

## Anexo B — Referências primárias

1. **Zhang, A. L., Kraska, T., Khattab, O.** (2026). *Recursive Language Models*.
   arXiv:2512.24601. <https://arxiv.org/abs/2512.24601>
2. **alexzhang13/rlm** (MIT OASYS lab). <https://github.com/alexzhang13/rlm>
   — referência de implementação; suporta backends (OpenAI/Anthropic), REPL
   environments (local, ipython, docker, modal, prime, daytona, e2b),
   `llm_query`, `llm_query_batched`, `rlm_query` (recursivo), `compaction`,
   `persistent` sessions, `custom_tools`/`custom_sub_tools`.
3. **alexzhang13/rlm-minimal**. <https://github.com/alexzhang13/rlm-minimal>
4. **Prime Intellect — prime-agent**. <https://github.com/PrimeIntellect-ai/prime-agent>
5. **Anthropic — Effective context engineering for AI agents**.
   <https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents>
   — memory tiers, just-in-time retrieval, compaction, structured notes,
   sub-agent architectures.
6. **Sourcegraph — Context engineering**.
   <https://sourcegraph.com/blog/context-engineering>
7. **DSPy.RLM**. <https://github.com/stanfordnlp/dspy>
8. **Headlong** (Laude Institute). <https://github.com/laude-institute/headlong>
9. **HALO — RLM-based Automatic Agent Optimization Loop** (context-labs).
   <https://github.com/context-labs/halo>
10. **Shinn et al. (2023)** — *Reflexion: Language Agents with Verbal
    Reinforcement Learning*. (base para M7 self-reflection)
11. **Yao et al. (2023)** — *Tree of Thoughts*. arXiv:2305.10601
12. **adaptive Graph of Thoughts** (2026). arXiv:2602.02007

## Anexo C — Métricas de complexidade estimadas (paper RLM)

Para contextualizar o que "RLM funcionando" entrega:

- **OOLONG 132k tokens**: GPT-5 score baseline → RLM(GPT-5-mini) score
  +114% (paper Fig. 4a).
- **OOLONG 263k tokens**: GPT-5 → RLM(GPT-5-mini) +49% (Fig. 4b).
- **BrowseComp-Plus 1000 docs**: GPT-5 colapsa; RLM(GPT-5) mantém
  performance máxima com custo linear (Fig. 5).
- **Sem degradação a 10M+ tokens** (paper afirma); custo escala linear com
  contexto via `peek`+`partition`+`map`.

Adaptação luarepl: implementar micro-bench com `AGENT_STATE.corpus_size` para
medir degradação antes/depois de M1.
