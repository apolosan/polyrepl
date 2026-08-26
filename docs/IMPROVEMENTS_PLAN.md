# luarepl — Plano Definitivo de Implementação (Roadmap M1–M12)

> **Base**: `docs/IMPROVEMENTS_REPORT.md` (análise 2026-08-26) + verificação de viabilidade
> contra `node_modules/@earendil-works/{pi-ai,pi-coding-agent}` + consulta MCP `design-patterns`
> + skill `pi-extension-developer-tdd` (D1–D10, P1–P5).
> **STATUS**: PLANO DEFINIDO E CONGELADO — execução NÃO iniciada nem autorizada (decisão do usuário, 2026-08-26).
> **Q1 APROVADA**: cortes mantidos — M6 KILL, M5 MERGE em M2, M10 DEFER, M11 KILL-default.
> **ATUALIZAÇÃO 2026-08-26**: evidência local confirma Rota ModelRegistry — `complete()` público na fachada "exposed to extensions"; S0 reduzido a validação comportamental; pacote público dispensa `pi-ai`. Ver §2.
> **Postura**: extremamente cética. Cada marco recebeu veredito GO / GO-CORTES / MERGE /
> KILL / DEFER com justificativa. Nada entra no cronograma sem teste RED enumerado,
> critério de kill e plano de rollback.
> **Governança**: ações exclusivamente via tool `luarepl`; versionamento via jj
> (Conventional Commits); execução via Bun; TDD estrito RED→GREEN→REFACTOR.

---

## 0. Veredito cético por marco (resumo executivo)

| Marco | Tema (report) | Veredito | Razão condensada |
|---|---|---|---|
| **S0** *(novo)* | Spike de viabilidade sub-LLM | **GO — obrigatório primeiro** | Superfície de API `pi-ai`/`ExtensionContext` NÃO confirmada por inspeção estática; M1 inteiro depende disso |
| **M1** | Sub-LLM PTC | **GO** após S0 verde | Único marco que cria valor RLM real; paper mostra ganhos >114% |
| **M2** | Chunking strategies | **GO** | Funções puras, zero dependência, absorve M5 |
| **M3** | Memory tiers T3/T4 | **GO-CORTES** | Store local `.agent/memory` (JSONL+índice); wrapper MCP só se extensão tiver acesso a cliente MCP — NÃO verificado |
| **M4a** | Detecção de janela + telemetria | **GO — paralela DESDE JÁ** | Só depende de ctx do host (`getContextUsage`, L243); zero sub-LLM |
| **M4b** | Compactação inteligente + notes | **GO (após M1)** | Auto-compact precisa de sub-LLM; técnica Anthropic validada; gatilho adaptativo por níveis |
| **M5** | JIT retrieval | **MERGE em M2** | `peek`/`grep`/`partition` JÁ SÃO os primitivos JIT; módulo dedicado seria duplicação |
| **M6** | Sub-agent decomposition | **KILL como marco próprio** | Cada `llm_query` já roda em janela isolada; paper usa depth=1; sobra só tracing → vira parte do journal (RF-26) |
| **M7** | Reflexion loop | **GO-LITE** | Loop fino sobre M1 (~80 linhas + testes); alto valor/custo |
| **M8** | Circuit breaker + adaptive timeout | **GO** | Contador simples + heurística p50×1.5 com floor/cap; sem ML, sem mágica |
| **M9** | Streaming | **GO-LITE** | Apenas progresso via `onUpdate` — protocolo de tool do pi NÃO entrega texto parcial ao LLM no meio da execução; prometer mais seria mentira |
| **M10** | Tree/Graph of Thoughts | **DEFER** até M12 evidenciar demanda | Faminto por tokens, especulativo; sem benchmark mostrando gargalo, é over-engineering |
| **M11** | Embeddings locais | **KILL (default)** | Nova dep pesada (`@xenova/*`) viola disciplina supply-chain (AGENTS.md P-5); opcional atrás de env flag SEM nova dep no default |
| **M12** | Benchmarks OOLONG/BrowseComp-lite | **GO — gate obrigatório** | Sem M12, "melhor que agente tradicional" permanece opinião |

**GATE DE EXECUÇÃO**: nenhuma frente inicia sem autorização explícita do usuário.

**Corte honesto**: 13 itens do report viram **8 frentes de trabalho** (S0, M1, M2[+M5], M3, M4, M7, M8, M9-lite) + **gate M12**, com M6/M11 mortos e M10 adiado por padrão. Maestria ≠ construir tudo; maestria = construir o que se sustenta sob escrutínio e provar com benchmark.

---

## 1. Elicitação consolidada de requisitos (P3)

Matriz única que governará TODOS os testes novos. Nenhum `it(` sem ID desta lista (D7/P2).

### 1.1 Requisitos Funcionais novos

| ID | Requisito | Marco |
|---|---|---|
| **RF-13** | `llm_query(prompt, ctx?, opts?)` disponível como função global no REPL; contexto passado por REFERÊNCIA a variável Lua (string grande nunca copiada para o prompt do root); retorna string do assistente | S0/M1 |
| **RF-14** | `llm_query_batched(jobs, opts)` executa fan-out paralelo respeitando `opts.max_concurrent` (default 4, teto 8); retorna array na ordem de entrada; falhas individuais não derrubam o batch (`Promise.allSettled`) | M1 |
| **RF-15** | `rlm_query(query, ctx, opts)` rastreia profundidade; excede `opts.max_depth` (default 1) ⇒ erro imediato `RLM_DEPTH_EXCEEDED` sem chamada de rede | M1 |
| **RF-16** | Orçamento por turno: contador global `AGENT_STATE._budget = {subcalls, tokens_in_est, tokens_out_est}`; exceder `opts.max_subcalls_per_turn` (default 16) bloqueia novas chamadas com erro claro | M1 |
| **RF-17** | Estratégias de chunking puras: `chunk_by_lines(n)`, `chunk_by_tokens(n)`, `chunk_by_separator(sep)`, `chunk_by_regex(pat)`, `chunk_overlap(base, n)` — determinísticas (mesmo input ⇒ mesmas fronteiras) | M2 |
| **RF-18** | Primitivas JIT expostas ao REPL: `ctx_peek(var_or_path, bytes)`, `ctx_grep(pattern)` (retorna linhas+offsets), `ctx_partition(n)` — operam sobre strings grandes sem copiar integralmente para output | M2 (=M5) |
| **RF-19** | Memória local append-only: `memory.store(text, meta)` grava JSONL em `.agent/memory/events.jsonl`; `memory.search(q, {limit})` busca keyword/FTS-lite sobre índice em `.agent/memory/index.json` | M3 |
| **RF-20** | Compactação INTELIGENTE do estado REPL (NÃO da janela de sessão — fronteira explícita): sinais duplos — REAL via `ctx.getContextUsage()` (primário) e heurística chars/4 (fallback documentado); política adaptativa por níveis: INFO (>70% ou >24k est) registra no envelope; SOFT (>85% ou >27k) sugere `compact_now()` ao agente; HARD (>95% ou >30k OU slope projetando overflow em ≤3 turnos) auto-compacta TRANSACIONALMENTE (sub-LLM resume eras → `.agent/eras/<ts>.json` → working set reiniciado; falha de backend mantém working set intacto). Delegação opcional `session_compact()` = thin wrapper opt-in sobre `ctx.compact` (L1253) | M4b |
| **RF-21** | Notes: `note.write(title, body)`, `note.read(title)`, `note.list()` persistindo em `.agent/notes/*.md` (append-safe, com frontmatter ts) | M4 |
| **RF-22** | Reflexion: `rlm_reflect(task_fn, rubric, {max_iters=3})` itera tentativa→crítica→refino até rubrica satisfazer ou esgotar iterções; cada iteração registrada no journal | M7 |
| **RF-23** | Circuit breaker: estado em `AGENT_STATE.cb={failures, opened_at}`; N falhas consecutivas (default 3) abrem circuito por `cooldown_ms` (default 5000); chamadas durante OPEN falham-fast sem rede; HALF_OPEN permite 1 prova | M8 |
| **RF-24** | Adaptive timeout: histórico de duração por assinatura de script em `AGENT_STATE._timing`; próximo timeout = min(cap, max(floor, p50×1.5)); floor 100ms, cap 120000ms | M8 |
| **RF-25** | Sub-chamadas >2s emitem progresso via `onUpdate` (percentual/fase), sem poluir `[OUTPUT]` final | M9 |
| **RF-26** | Journal estende schema: eventos `sub_llm_start/sub_llm_end/sub_llm_error` com `subcall_id`, modelo, duração, tokens estimados — auditáveis e replay-áveis | M1 |
| **RF-27** | Telemetria de janela POR TURNO: lê `ctx.getContextUsage()` (uso REAL do modelo ativo; fallback heurístico chars/4 sobre working set quando undefined); calcula slope (Δtokens/Δturno, últimas k medições) e ETA até limite; classifica nível INFO/SOFT/HARD; expõe no envelope `[STATE]` (`window_usage`, `level`, `eta_turns`) e registra transições de nível no journal (`window_level`) | M4a |

### 1.2 RNF novos

| ID | Métrica | Meta | Como testado |
|---|---|---|---|
| **RNF-07** | Latência sub-LLM P50 | < 2 s (backend FAKE em teste; real medido em M12) | fake clock + backend stub |
| **RNF-08** | Fan-out efetivo | ≥ 8 paralelas sem erro de pool (stub síncrono) | batched com 8 jobs |
| **RNF-09** | Token economy | RLM ≤ 1.5× direct-call em OOLONG-lite (M12) | benchmark |
| **RNF-10** | Depth cap | `max_depth` violado ⇒ erro < 5 ms, zero rede | unit puro |
| **RNF-11** | Concurrency cap | >8 simultâneas ⇒ enfileiradas, ordem preservada | unit com stub contando picos |
| **RNF-12** | Secrets | NUNCA em logs de sub-LLM; redator remove `sk-\w{8,}`-like por padrão | unit sobre logger |
| **RNF-13** | CB recovery | OPEN→HALF_OPEN em ≤ cooldown+100 ms | fake timers |
| **RNF-14** | Suite total | segue < 5 s — TODO backend de LLM em unit/integration é FAKE injetável | vitest run |
| **RNF-15** | Cobertura `src/rlm/**` | ≥ 90% statements, 100% nos paths de erro/cap | coverage v8 |
| **RNF-16** | Backend indisponível | erro tipado em < 200 ms, sessão REPL vive | stub lançando ECONNREFUSED |
| **RNF-17** | Custo observável | todo turno com subcalls loga tokens in/out estimados no envelope `[STATE]` | assert de envelope |
| **RNF-18** | Compaction quality | ratio ≥10× em fixture golden; fatos `note.*` 100% preservados; decisão de nível determinística dado o mesmo histórico | golden-file + propriedade |

### 1.3 Cenários canônicos a cobrir (por frente)

- Nominal: query simples com ctx pequeno; batch 4×; chunk 10k→10×1k.
- Variante: ctx nulo; prompt vazio (rejeitado); overlap preservando frase na fronteira.
- Exceção: depth violado; budget violado; backend down; resposta malformada (não-string).
- Race: duas sub-chamadas concorrentes escrevendo journal; abort no meio do batch (restante cancelado).
- Falha parcial: job 2/4 falha ⇒ resultados 1,3,4 presentes + erro tipado no slot 2.
- Idempotência: `memory.store` duplicado gera 2 entradas (append é fato), `search` estável.

---

## 2. Viabilidade técnica — evidências coletadas (cética, com lacunas declaradas)

| Hipótese | Evidência | Status |
|---|---|---|
| `pi-ai` exporta função de completion utilizável por extensions | `dist/compat.d.ts` referencia `complete/streamComplete`; módulos por-provider (`openai-completions`, `anthropic-messages`, …) existem; **export top-level não confirmado** por grep em `index.d.ts`. SUPERSEDED: rota `compat` abandonada (2026-08-26) em favor da fachada do host | ✅ OK via Rota R |
| Extension acessa credenciais | `AuthStorage.setRuntimeApiKey(provider, key)` usado nos exemplos e2e oficiais da skill | ✅ |
| Extension acessa modelos | `ModelRegistry` exportado por `pi-coding-agent/dist/index.d.ts:L11` | ✅ |
| `ExtensionContext` expõe registry/auth à tool | Tipo não localizado onde procurado (`extensions/types.d.ts` inexistente); localizado: `core/extensions/types.d.ts:L209` — `ctx.modelRegistry: ModelRegistry` ("for API key resolution", L221) e `ctx.model` (L223) | ✅ CONFIRMADO |
| **Rota R (PRIMÁRIA, NOVA)** | `ctx.modelRegistry.complete(model, context, options?): Promise<AssistantMessage>` — fachada pública "Synchronous compatibility facade exposed to extensions"; resolve key/OAuth/retry no host; `find(provider,modelId)` para modelo alternativo; `getApiKeyForProvider(p)`; `registerProvider(nome, ProviderConfigInput)` p/ backends locais (vLLM/Ollama) | ✅ CONFIRMADO (`model-registry.d.ts:L37,L30,L36,L45`) — ZERO import de `pi-ai` |
| Tool pode emitir updates incrementais | `onUpdate` presente na assinatura `execute(toolCallId, params, signal, onUpdate, ctx)` (skill, Etapa 3) | ✅ |
| Streaming real de tokens até o LLM caller | Protocolo de tool do pi não define texto parcial ao modelo durante execute | ❌ → M9 fica GO-LITE |

**Decisão decorrente (ATUALIZADA 2026-08-26, pós-evidência ModelRegistry)**: S0 valida comportamento (~horas): 1 chamada real via `ctx.modelRegistry.complete`, formato de `Context` (systemPrompt+messages), extração de texto de `AssistantMessage`, campos de `ProviderConfigInput`. Fallback NO-GO: adapter fetch OpenAI-compatible via env `LUAREPL_LLM_BASE_URL/_MODEL/_KEY` (~80 linhas, cobre vLLM/Ollama/LM Studio/Groq) — também sem `pi-ai`.

---

## 3. Design patterns (D6 — consulta registrada)

Fonte: MCP `design-patterns` nesta sessão. Alternativas descartadas com motivo.

| Frente | Problema | Padrão escolhido (confiança) | Alternativas descartadas | Custo complexidade | Impacto em testes |
|---|---|---|---|---|---|
| M1/S0 | Chamada LLM como função de código | **Gateway/Facade** (`src/rlm/backend.ts`) sobre `ctx.modelRegistry` — fachada do host; zero import de `pi-ai` | Provider direto espalhado (acoplamento); SDK session round-trip (não é PTC real) | Baixa — 1 interface + adapters | FakeBackend injetável ⇒ unit sem rede (RNF-14) |
| M1 | Falha individual em batch | **Parallelization Pattern** (71%) + allSettled | Promise.all (falha total); fila serial (latência) | Baixa | Teste de falha-parcial enumerado (§1.3) |
| M2 | Algoritmos de fatiamento intercambiáveis | **Strategy** (99%) | If/else gigante (OCP violado); regex única (frágil) | Média-baixa — famílias puras | Tabela de casos por estratégia; propriedade de determinismo |
| M3 | Busca sem servidor vetorial | **Data Partitioning** (55%) simplificado: JSONL + índice invertido keyword | SQLite/better-sqlite3 (nova dep — P-5 exige justificativa forte; NEGADA por ora); FTS5 nativo (dep binária) | Baixa | Corpus fixture + asserts de ranking estável |
| M4 | Resumo de eras + notas | **Template Method** leve (pipeline compact) | Compaction implícito no host (opaco) | Baixa | Golden-file do sumário com FakeBackend |
| M7 | Loop crítica/refino | **Retry-with-Backoff** adaptado (72%) com rubric predicate | Reflexion full-paper com memória episódica externa (over-engineering v1) | Baixa | FakeBackend scriptado por iteração |
| M8 | Falhas transitórias de subprocess/API | **Retry Pattern** (65%) + **Exception Handling & Recovery** (62%); breaker = contador Memento em `AGENT_STATE.cb` | lib externa (opossum — dep desnecessária) | Baixa | Fake timers; sequência fail→fail→fail→OPEN→half-open |
| M8b | Timeout adaptativo | Heurística p50×1.5 com floor/cap (sem pattern pesado) | EWMA/ML (injustificável) | Mínima | Séries sintéticas de duração |
| M9 | Progresso percebido | Observer já nativo (`onUpdate`) | Stream de tokens (protocolo não suporta) | Zero | Assert de eventos onUpdate recebidos |
| Transversal | Auditoria de sub-chamadas | Event-sourcing leve no journal existente (Observer) | Log solto em stdout (não replay-ável) | Zero-novo | Schema de evento versionado |

---

## 4. Arquitetura alvo (delta sobre a atual)

```
src/
  tools/luarepl.ts          # injeta globals RLM no preamble do turno (único ponto de colagem)
  rlm/
    backend.ts              # interface LLMBackend + FakeBackend (testes) + HostRegistryBackend (Rota R, primária) + FetchEnvBackend (fallback env, sem pi-ai)
    llm-query.ts            # llm_query / llm_query_batched / rlm_query + budget + caps
    chunking/
      index.ts              # Strategy registry: lines/tokens/separator/regex/overlap
      jit.ts                # ctx_peek / ctx_grep / ctx_partition (RF-18)
    memory-store.ts         # JSONL + índice invertido keyword (RF-19)
    compaction.ts           # eras + summarize-via-subllm (RF-20)
    notes.ts                # note.write/read/list (RF-21)
    reflect.ts              # rlm_reflect (RF-22)
    resilience.ts           # circuit breaker + adaptive timeout (RF-23/24)
    redact.ts               # redator de secrets p/ logs (RNF-12)
    progress.ts             # onUpdate throttle (RF-25)
tests/
  unit/rlm/{backend,llm-query,chunking,jit,memory-store,compaction,notes,reflect,resilience,redact}.test.ts
  integration/rlm/{preamble-injection,budget-turn,journal-subevents}.test.ts   # spawn REAL lua -i + FakeBackend
  e2e/rlm/session.test.ts                                                       # createAgentSession + stub tool
  bench/oolong-lite.bench.ts                                                    # M12 (fora da suite <5s)
```

Regras de colagem: `tools/luarepl.ts` recebe `deps` via factory (já existe padrão `setBuiltinGuard`); preamble declara globals apenas se `deps.rlm.enabled`. Nenhuma import de `pi-ai` fora de `backend.ts`.

---

## 5. Plano por frente (escopo mínimo, RED enumerado, kill criteria, rollback)

### S0 — SPIKE viabilidade sub-LLM (0.5–1 dia) — GO obrigatório
- **Escopo** (ATUALIZADO 2026-08-26): validar comportamentalmente a Rota R — protótipo chamando `ctx.modelRegistry.complete(model, context)` dentro de execute(); confirmar formato de `Context`, extração de `AssistantMessage`→string, e campos aceitos por `registerProvider(nome, ProviderConfigInput)`.
- **RED (teste de contrato)**: `tests/unit/rlm/backend.test.ts` → `it('RF-13/S0: HostRegistryBackend completa via ctx.modelRegistry e retorna string (FakeRegistry em teste)')`.
- **GO se**: 1 chamada real retorna texto; compila sob `verbatimModuleSyntax` SEM importar `pi-ai`; `peerDependencies` fica só com `pi-coding-agent`.
- **NO-GO se**: fachada falhar em runtime. Fallback já especificado: FetchEnvBackend via `LUAREPL_LLM_*` (sem nova dep). Reabrir §9.Q2 somente se ambos falharem.
- **Rollback**: spike é branch descartável; nada entra em `src/`.

### M1 — Sub-LLM PTC (2–3 semanas) — GO pós-S0
- **Escopo**: `backend.ts`, `llm-query.ts`, budget, caps, journal RF-26, redactor RNF-12, injeção no preamble. REMOVER `@earendil-works/pi-ai` de `peerDependencies` (pacote público depende só de `pi-coding-agent`).
- **Testes RED (nomes canônicos)**:
  - `RF-13: llm_query injetada no preamble resolve e retorna texto do FakeBackend`
  - `RF-13: contexto por referência — string 200k não aparece no transcript do root (assert no envelope)`
  - `RF-14: batched com 8 jobs respeita max_concurrent=4 (pico observado pelo stub)`
  - `RF-14: job 2/4 falho preserva resultados 1,3,4 e erro tipado no slot`
  - `RF-15: depth excedido erro RLM_DEPTH_EXCEEDED sem tocar backend (spy zero calls)`
  - `RF-16: 17ª subcall do turno bloqueada com BUDGET_EXCEEDED; contador reset no turno novo`
  - `RF-26: journal contém sub_llm_start/end com subcall_id e tokens estimados`
  - `RNF-12: logger NUNCA emite chave sk-... (corpus com seed secreta)`
  - `RNF-16: backend ECONNREFUSED ⇒ erro tipado <200ms, turno seguinte vivo`
- **Kill criteria**: custo real por query > 3× estimado em smoke manual ⇒ revisar modelo default antes de prosseguir.
- **Rollback**: feature flag `LUAREPL_RLM=0` desliga injeção de globals; suíte base M0 intocada.

### M2(+M5) — Chunking + primitivos JIT (1–2 semanas)
- **RED**: `RF-17: chunk_by_tokens determinístico em corpus aleatório (propriedade, 100 runs)`; `RF-17: chunk_overlap preserva sentença na fronteira`; `RF-18: ctx_grep retorna offsets e NÃO despeja corpo no OUTPUT`; `RF-18: partition(4)+batched resolve contagem estilo OOLONG-mini end-to-end com FakeBackend`.
- **Kill criteria**: se alguma estratégia exigir tokenizer exato de vendor ⇒ substituir por heurística chars/4 documentada (precisão não é o objetivo aqui; determinismo sim).
- **Rollback**: módulo isolado; remoção não afeta M1.

### M3 — Memory store local (1 semana) — GO-CORTES
- **Escopo cortado**: wrapper MCP `vector-memory`/`codebase-state-manager` ADIADO até confirmar acesso a clientes MCP pela extension (pergunta §9.Q3). Entregue: RF-19 local.
- **RED**: `RF-19: store+search roundtrip com ranking estável (corpus 200 docs fixture)`; `RNF: search 1k entradas <50ms (unit, in-mem)`; `RF-19: crash entre append e index rebuild auto-repara no load`.
- **Kill criteria**: índice keyword mostrar recall <70% em fixture rotulada ⇒ escalar decisão (Q4) antes de crescer escopo.
- **Rollback**: diretório `.agent/memory` é dado, não código; deletar = reset limpo.

### M4a — Detecção de janela + telemetria (0.5–1 semana, PARALELA desde já)
- **Por que agora**: depende apenas de `ctx` do host (já existe em toda tool execute); NÃO espera M1. Dá ao agente visibilidade ANTES de qualquer compactação existir.
- **RED**: `RF-27: envelope [STATE] carrega window_usage REAL quando getContextUsage disponível (FakeCtx)`; `RF-27: fallback chars/4 quando retorno undefined`; `RF-27: slope+ETA calculados de série sintética; nível classificado deterministicamente`; `RF-27: transições INFO→SOFT→HARD registradas no journal`.
- **Kill criteria**: se `ContextUsage` não expuser % utilizável ⇒ documenta-se conversão e segue com heurística como primária (decisão registrada).
- **Rollback**: feature flag `LUAREPL_WINDOW_TELEMETRY=0`; nenhum outro módulo afetado.

### M4b — Compactação inteligente + notes (1–2 semanas, após M1)
- **Momento certo**: logo após M1 e ANTES de M12 — benchmarks consomem contexto longo; rodá-los sem HARD auto-compact inflaria custo e contaminaria métricas.
- **Escopo**: política de níveis sobre sinais do M4a (HARD ⇒ auto-compact transacional via sub-LLM); eras + notes (RF-21); delegação opt-in `session_compact()` sobre `ctx.compact`.
- **RED**: `RF-20: HARD dispara auto-compact e arquiva era`; `RF-20: decisão usa sinal REAL quando presente (heurística só em fallback — assert do caminho)`; `RF-20: slope projeta overflow ≤3 turnos ⇒ HARD mesmo abaixo do threshold fixo`; `RF-20: factos note.* sobrevivem`; `RF-20: falha de backend mantém working set intacto`; `RF-21: note.write/read/list roundtrip com frontmatter`; `RNF-18: ratio ≥10× em fixture golden`.
- **Kill criteria**: ratio <10× ⇒ ajustar prompt de sumário ANTES de expor flag pública.
- **Rollback**: eras são arquivos; `LUAREPL_AUTO_COMPACT=0` deixa HARD apenas sugerindo.

### M7 — Reflexion lite (3–4 dias, após M1)
- **RED**: `RF-22: converge em 2 iterações com rubric satisfeita (scripted backend)`; `RF-22: max_iters respeitado e última tentativa retornada com flag exhausted`; `RF-22: cada iteração no journal`.
- **Rollback**: helper puro; delete = sem traço.

### M8 — Resiliência (1 semana; independente de M1 exceto integração)
- **RED**: `RF-23: 3 falhas ⇒ OPEN; chamada em OPEN falha-fast (<5ms, zero rede)`; `RF-23: HALF_OPEN após cooldown permite 1 prova; sucesso fecha`; `RF-24: série [1s,1s,2s] ⇒ próximo timeout ≈ p50×1.5 clampado`; `RF-24: floor/cap respeitados`; `RNF-13: recovery ≤ cooldown+100ms (fake timers)`.
- **Rollback**: `AGENT_STATE.cb=nil` reseta; heurística tem switch `LUAREPL_ADAPTIVE_TIMEOUT=0`.

### M9-lite — Progresso onUpdate (2–3 dias, após M1)
- **RED**: `RF-25: subcall >2s emite ≥1 onUpdate antes de resolver (fake clock)`; `RF-25: OUTPUT final idêntico com e sem progress (nenhum vazamento)`.
- **Kill criteria**: se onUpdate saturar UI em batch 8× ⇒ throttle para 1 ev/s (já especificado em progress.ts).

### M12 — Gate de benchmark (2 semanas, após M1+M2)
- **Escopo**: `bench/oolong-lite.bench.ts` gerador sintético OFFLINE (sem download; licença zero): 60 queries distribucionais sobre corpus 40–90k tokens; braços: direct-call vs RLM(M1+M2); métricas score/custo/tempo. BrowseComp-lite idem com 300 docs.
- **Critério de sucesso global (do report §5.3)**: RLM resolve casos que direct falha; custo ≤2×; tempo razoável com paralelismo.
- **FORA da suite <5s**: roda via `bun run bench`, tag `@bench`, CI nightly.
- **Se falhar**: NÃO embarcar narrativa de sucesso — publicar números, diagnosticar, iterar M2/M4 antes de qualquer claim.

### M6 / M10 / M11 — destino
- **M6 KILL**: valor remanescente (tracing) já coberto por RF-26. Reabrir SOMENTE se M12 provar necessidade de janelas isoladas com estado próprio (improvável; paper usa depth=1).
- **M10 DEFER**: reavaliar pós-M12 com dado real de gargalo em tarefas multi-caminho.
- **M11 KILL default**: opcional futuro SEM dep nova (ex.: consumir embeddings já calculados por MCP externo). Nunca no bundle default (P-5).

---

## 6. Sequenciamento (grafo crítico)

```
S0 ──GO──► M1 ──┬──► M2(+M5) ──┐
                ├──► M4b ───────┤
                ├──► M7 ────────┼──► M12 (gate) ──► (M10? reavaliação)
                └──► M9-lite ───┘
        M4a ────────────────────┘ (PARALELA desde já — só depende de ctx do host)
        M8 ─────────────────────┘ (paralelo, sem dep de M1 p/ unit)
        M3 ─────────────────────┘ (paralelo, sem dep)
```

- Paralelizáveis desde já: **M3, M8** (não tocam backend).
- Crítico: **S0 → M1 → M2 → M12**. Qualquer atraso aqui atrasa a prova de valor.
- Cada frente = 1+ changes jj com `feat:`/`test:` atômicos; merge só com gate 100% verde (P4) + lint/build 0/0 (Restrição 9).

---

## 7. Orçamento e Definition of Done

| Dimensão | Meta |
|---|---|
| Suite unit+integration+e2e | < 5 s (RNF-14; LLM sempre FakeBackend) |
| Benchmarks | fora da suite; nightly |
| Cobertura | `src/rlm/**` ≥90%; paths de cap/erro 100% (RNF-15) |
| Lint/build | 0 erros 0 warnings por frente (Restrição 9) |
| Sensibilidade | por frente: ≥1 bug injetado ⇒ ≥1 teste falha (Restrição/skill §5) |
| Docs | README + `tests/REQUIREMENTS.md` atualizados COM a frente (não depois) |
| Versionamento | `jj describe` Conventional Commits por change; zero git direto |

**DoD global**: todas as frentes GO concluídas + M12 publicado com números + memórias/estado T2–T4 registrados + envelope `[END]` de cada turno auditável.

---

## 8. Riscos transversais (top 8, com dono e gatilho de escala)

| # | Risco | Prob. | Impacto | Mitigação | Gatilho de escala |
|---|---|---|---|---|---|
| 1 | S0 falha (API inacessível) | Média | Alto | spike curto; alternativas pré-mapeadas | imediato ao NO-GO |
| 2 | Custo API explode em uso real | Alta | Alto | caps RF-16 + RNF-17 visível no envelope | custo/turno >2× estimativa 2 dias seguidos |
| 3 | Sub-LLM vaza segredo em log | Baixa | Alto | redactor RNF-12 default-on + teste com seed | qualquer match em auditoria |
| 4 | Suite passa dos 5s | Média | Médio | fakes obrigatórios; bench separado; pool forks | qualquer frente com integration >150ms médio |
| 5 | Recursão infinita de usuário | Média | Alto | depth cap + budget (hard, sem opt-out acima de limites seguros) | qualquer hang >timeout |
| 6 | Compaction perde facto crítico | Média | Médio | notes.* protegidos; golden tests; transacional | perda em fixture golden |
| 7 | Scope creep (reabrir M6/M10/M11) | Média | Médio | este documento É o contrato; mudança exige revisão aqui | pedido fora do DoD |
| 8 | Divergência wc × índice git (jj/git colocate) | Baixa | Médio | checar `jj st` antes de cada describe; Restrição 12 | qualquer divergência ⇒ PARAR e escalar |

---

## 9. Perguntas abertas — NÃO assumirei sozinho (P3 escalonamento)

1. **Q1 — Vereditos de corte**: ✅ **APROVADA pelo usuário (2026-08-26)** — cortes mantidos (KILL M6; MERGE M5→M2; DEFER M10; KILL-default M11). Texto original da pergunta: "aprova KILL de M6, MERGE de M5, DEFER de M10 e KILL-default de M11? (Alternativa: build completo literal do report — rejeitada por esta análise, mas decisão é sua." )
2. **Q2 — Se S0 der NO-GO** *(atualizada: primária = ModelRegistry)*: prefere (a) adapter fetch OpenAI-compatible via env `LUAREPL_LLM_*` (vLLM/Ollama/LM Studio), (b) aguardar correção na plataforma, ou (c) congelar RLM e priorizar M3/M8?
3. **Q3 — Acesso a MCP pela extension**: sabe SE extensions conseguem chamar clientes MCP do host? Se sim, M3 ganha wrappers T3/T4; senão, store local cobre.
4. **Q4 — Recall do índice keyword**: se <70% no fixture, aceita introduzir UMA dep de embedding local (peso ~30MB, supply-chain justificada) ou mantemos keyword e documentamos limite?
5. **Q5 — Caps defaults**: confirma `max_depth=1`, `max_concurrent=4`, `max_subcalls_per_turn=16` como defaults de produção?
6. **Q6 — Modelo do sub-LLM**: default = mesmo modelo da sessão, com `opts.model` para override barato? Algum modelo preferido para sub-chamadas?

---

## 10. Checklist executivo por PR (Apêndice E do AGENTS.md, especializado)

- [ ] Todo `it` nomeado com RF-NN/RNF-NN desta matriz (ou atualização dela NO MESMO PR)
- [ ] RED demonstrado (log do primeiro run falhando anexado ao change jj)
- [ ] Padrões §3 citados no commit body quando aplicáveis
- [ ] 100% verde sem skip; lint+build 0/0; sensibilidade provada
- [ ] Zero ação fora da tool `luarepl` (pós-M0); zero `git` direto; tudo via Bun
- [ ] Envelope `[ENV]…[END]` presente nos turnos de desenvolvimento
- [ ] Memória T3 + transição T4 + events.log atualizados no fechamento da frente

*Fim do plano. Este documento é o contrato de execução; desvios exigem revisão explícita aqui antes de código.*

---

> **Emenda janela/compactação (2026-08-26)**: RF-27 criado (telemetria M4a paralela), RF-20 reescrito (política adaptativa INFO/SOFT/HARD, sinais duplos, fronteira de sessão explícita), RNF-18 criado, M4 dividido em M4a/M4b com ordem definida no grafo.
> **Nota de fechamento (2026-08-26)**: Q1 respondida e aprovada; Q2–Q6 permanecem abertas mas NÃO bloqueiam o congelamento do plano. Execução de qualquer frente (inclusive S0) exige ordem explícita do usuário.
