// RF-321/RF-326: pt-BR message catalog (Brazilian Portuguese translation).
// KEY SET and `{placeholder}` SETS MUST match en-us.ts exactly (RF-326 —
// verified by i18n-core.test.ts). Acronyms (SOLID/DRY/KISS/YAGNI/SoC) are
// universal; explanatory prose is translated.
export const ptBr: Record<string, string> = {
  // Menu (RF-330)
  "menu.title": "menu da extensão polyrepl",
  "menu.subtitle": "polyrepl é uma ferramenta única e consolidada — um REPL sobre {backends}, comutação auto-exclusiva.",
  "menu.version": "versão",
  "menu.statusHeading": "Estado",
  "menu.status.activeRepl": "Backend REPL ativo",
  "menu.status.tool": "Ferramenta polyrepl",
  "menu.status.learning": "Aprendizado não-supervisionado",
  "menu.status.async": "Modo assíncrono",
  // RF-CLM-STATUS-METRICS: rótulos do status do CLM (Context Lifecycle Manager).
  "menu.status.clm": "Modo CLM",
  "menu.status.clmDelegated": "pi-clm (delegado)",
  "menu.status.clmTool": "Ferramenta CLM",
  "menu.status.clmSession": "Sessão CLM",
  "menu.status.clmDoc": "Documento CLM",
  "menu.status.clmRev": "Revisão CLM",
  "menu.status.clmBlocks": "Blocos CLM",
  "menu.status.clmPending": "Edições pendentes CLM",
  "menu.status.clmManaged": "Tokens gerenciados pelo CLM",
  "menu.status.clmInjected": "Tokens injetados pelo CLM no LLM",
  "menu.status.clmMirror": "Arquivo espelho do CLM",
  "menu.status.clmProtected": "Blocos protegidos do CLM",
  "menu.status.clmRoles": "Distribuição de papéis CLM",
  "menu.status.builtins": "Ferramentas nativas ativas",
  "menu.status.extensions": "Ferramentas de outras extensões ativas",
  "menu.status.locale": "Idioma da interface",
  "menu.status.yes": "sim",

  "menu.status.activeOfTotal": "ativos/total",
  "menu.status.no": "não",
  "menu.commandsHeading": "Comandos",
  "menu.cmd.builtin": "builtin ativar|on | desativar|off",
  "menu.cmd.clm": "clm ativar|on | desativar|off",
  "menu.cmd.clm.detail": "Alterna o Context Lifecycle Manager (live mirror + live_context_tool). Persiste em .agent/polyrepl-state.json.",
  "menu.cmd.builtin.detail": "Restaura ou remove as built-in tools do pi (extensions + polyrepl tool permanecem).",
  "menu.cmd.tools": "tools ativar|on | desativar|off",
  "menu.cmd.tools.detail": "Liga ou desliga AMBAS as famílias de ferramentas (builtin + extension) num comando só.",
  "menu.cmd.extension": "extension ativar|on | desativar|off",
  "menu.cmd.extension.detail": "Restaura ou remove tools de outras extensions/MCP (polyrepl tool permanece).",
  "menu.cmd.lua": "lua ativar|on | desativar|off",
  "menu.cmd.lua.detail": "Alterna o backend da polyrepl tool para Lua (python desliga sozinho, auto-exclusivo).",
  "menu.cmd.python": "python ativar|on | desativar|off",
  "menu.cmd.python.detail": "Alterna o backend da polyrepl tool para Python (lua desliga sozinho, auto-exclusivo).",
  "menu.cmd.js": "js ativar|on | desativar|off",
  "menu.cmd.js.detail": "Alterna o backend da ferramenta polyrepl para JavaScript via Node.js >= 18 (auto-exclusivo).",
  "menu.cmd.julia": "julia ativar|on | desativar|off",
  "menu.cmd.julia.detail": "Alterna o backend da polyrepl tool para Julia (requer Julia 1.10+).",
  "menu.cmd.lisp": "lisp ativar|on | desativar|off",
  "menu.cmd.lisp.detail": "Alterna o backend da polyrepl tool para Common Lisp via SBCL.",
  "menu.cmd.language": "language [<id>]",
  "menu.cmd.language.detail": "Lista as locales de UI disponíveis, ou troca para <id> (pt-br | en-us).",
  "menu.cmd.panel": "panel [status|commands|toggles|settings]",
  "menu.cmd.panel.detail": "Abre o painel de controle interativo (volta a este menu quando headless).",
  "menu.cmd.toolOnOff": "on | off | ativar | desativar",
  "menu.cmd.toolOnOff.detail": "Alterna a polyrepl tool dentro/fora do conjunto ativo (guard de lockout mantém builtins/extensions).",
  "menu.cmd.learning": "learning on|off|ativar|desativar",
  "menu.cmd.reflection": "reflection on|off|ativar|desativar",
  "menu.cmd.reflection.detail": "Desliga a seção [REFLEXÃO] e poupa a análise do sub-LLM; o corpus do aprendizado para de crescer enquanto estiver desligado.",
  "menu.cmd.learning.detail": "Aprendizado não supervisionado: telemetria + padrões. ATIVO por padrão; .agent/polyrepl-state.json; piso de 20 turnos.",
  "menu.cmd.libraries": "libraries install|status",
  "menu.cmd.libraries.detail": "Provisiona as bibliotecas de docs/LIBRARIES_REPORT.md no interpretador REPL. Síncrono.",
  "menu.cmd.binaries": "binaries install|status",
  "menu.cmd.binaries.detail": "Provisiona as toolchains Julia e SBCL para JULIAREPL/LISPREPL. Síncrono.",
  "binaries.usage": "Uso: /polyrepl binaries install|status",
  "binaries.status.header": "Status do provisionamento de toolchains:",
  "binaries.status.missing": "não provisionado",
  "binaries.install.done": "Provisionamento de toolchains concluído — instalados: {installed}; já prontos: {ready}; falhas: {failed}.",
  "binaries.auto.failed": "polyrepl: o provisionamento automático de Julia/SBCL falhou para {tools}; rode /polyrepl binaries install para ver o motivo.",
  "menu.tip": "dica: /polyrepl puro é somente leitura — nunca altera o conjunto ativo.",
  "libraries.usage": "Uso: /polyrepl libraries install|status",
  "libraries.install.done": "Instalação concluída — instaladas: {installed}; já presentes: {present}; falhas: {failed}.",
  "libraries.install.blocked": "A instalação de bibliotecas está desabilitada pela política do ambiente",
  "libraries.status.header": "Status do provisionamento de bibliotecas:",
  "libraries.status.ready": "overlay-de-boot",
  "libraries.auto.installed": "polyrepl: as bibliotecas de docs/LIBRARIES_REPORT.md foram instaladas para este projeto (primeira execução após a instalação).",

  // Rótulos das seções do envelope (RF-330-b / RF-348) — localizados no
  // momento da renderização. O parser usa a forma canônica em inglês
  // (`section.label`); o cabeçalho renderizado `## [RÓTULO]` usa a tradução.
  // Conectado em `src/repl/envelope.ts`.
  "env.section.ENV": "AMBIENTE",
  // RF-NMCP-010: superficie MCP nativa (secao [MCP] one-shot).
  "env.section.MCP": "MCP",
  "mcp.section.header": "mcp.call(server, tool, args) — {count} servidor(es) configurado(s)",
  "mcp.section.hint": "mcp.tools(servidor) lista os nomes exatos das ferramentas; chame com mcp.call(servidor, ferramenta, args). UMA chamada de ferramenta MCP por execução do polyrepl — uma segunda chamada exige uma NOVA execução do polyrepl.",
  "mcp.section.empty": "nenhum servidor MCP configurado — adicione .pi/mcp.json, .pi/.mcp.json ou .pi/mcp-adapter.json",
  "mcp.section.state.off": "desligado",
  "mcp.section.state.auth": "requer-login",
  "mcp.section.state.direct": "direto",
  "env.section.HELPERS": "AJUDANTES",
  "env.section.LEARNING": "APRENDIZADO",
  "env.section.STATE": "ESTADO",
  "env.section.QUEUE": "FILA",
  "env.section.INPUT": "ENTRADA",
  "queue.running": "em execução",
  "queue.test": "teste",
  "queue.completed": "concluídos",
  "queue.none": "nenhum",
  "queue.promoted": "Turno ainda em execução após {seconds} s: promovido ao job assíncrono {id}. O resultado vai para o registro de jobs; leia com helpers.jobs.output(\"{id}\") (shell: jobs_output {id}) e encerre com helpers.jobs.ack(\"{id}\").",
  "queue.push": "job assíncrono {id} do polyrepl ({kind}) terminou: {status}. Leia com helpers.jobs.output(\"{id}\").",
  "queue.refused_test": "Executor de testes detectado ({detected}); use helpers.test.run(command) — com /polyrepl async ligado, testes sempre rodam na fila de jobs.",
  "queue.note.ignored": "pedido {name} ignorado: {reason}",
  "queue.note.killed": "{id} encerrado",
  "queue.note.not_running": "{id} não está em execução; kill ignorado",
  "queue.note.test_started": "test.run iniciou {id}",
  "queue.note.test_joined": "test.run juntou-se ao teste idêntico em execução {id}",
  "queue.note.test_refused": "test.run recusado: fila de testes ocupada com {id}",
  "notice.async.on": "async: on (turnos acima de 40 s viram jobs; testes rodam na fila de jobs)",
  "notice.async.off": "async: off (todo turno é síncrono)",
  "notice.async.invalid": "uso: /polyrepl async on|off",
  "notice.async.auto_off": "async: off (desligado automaticamente: {label} grava o AGENT_STATE dentro do turno, então não pode rodar como job)",
  "menu.cmd.async": "async on|off",
  "menu.cmd.async.detail": "Turnos que passam de 40 s viram jobs em segundo plano listados em [FILA]; testes sempre rodam na fila de jobs.",
  "env.section.OUTPUT": "SAÍDA",
  "env.section.REFLECTION": "REFLEXÃO",
  "env.section.CONTEXT": "CONTEXTO",
  "env.section.DUMP": "DUMP",  // termo técnico mantido em inglês
  "env.section.END": "FIM",
  "env.section.GOAL": "OBJETIVO",
  "env.section.MEMORY": "MEMÓRIA",

  // Language subdomain (RF-322/323/327)
  "language.listHeader": "Idiomas disponíveis da interface",
  "language.activeMarker": "ativo",
  "language.available": "Mude com: /polyrepl language <id>",
  "language.switched": "Idioma da interface definido para {id} ({label}).",
  "language.already": "Idioma da interface já é {id} ({label}) — sem alteração.",
  "language.invalid": "Idioma desconhecido: {id}.",
  "language.invalidAvailable": "Idiomas disponíveis: {ids}.",

  // Builtin subdomain (RF-110/111)
  "builtin.alreadyOff": "polyrepl builtin: já desativado — nada a fazer.",
  "builtin.deactivated": "polyrepl builtin: {count} ferramenta(s) nativa(s) DESATIVADAS; {remaining} ativas (ferramentas polyrepl + extensões/MCP).",
  "builtin.nothingToRestore": "polyrepl builtin: nada para restaurar — todas já ativas.",
  "builtin.restored": "polyrepl builtin: {count} ferramenta(s) nativa(s) RESTAURADAS; {remaining} ativas no total.",

  // Extension subdomain (RF-120/121)
  "extension.alreadyOff": "polyrepl extension: nada para desativar — todas já inativas.",
  "tools.enabled": "polyrepl tools: AMBAS as famílias de ferramentas estão LIGADAS — builtin e extension ativas.",
  "tools.disabled": "polyrepl tools: AMBAS as famílias de ferramentas estão DESLIGADAS — builtin e extension removidas.",
  "extension.deactivated": "polyrepl extension: {count} ferramenta(s) de outras extensões DESATIVADAS; {remaining} ativas (ferramentas polyrepl + nativas).",
  "extension.nothingToRestore": "polyrepl extension: nada para restaurar — todas já ativas.",
  "extension.restored": "polyrepl extension: {count} ferramenta(s) de outras extensões RESTAURADAS; {remaining} ativas no total.",

  // REPL language toggle (RF-335) — prefixed with [LUAREPL]/[PYREPL] in the handler.
  "repl.activated": "polyrepl {lang}: {tool} ATIVA ({other} desativa automaticamente, mutuamente exclusivo). {total} ferramentas ativas.",
  "repl.selected": "{label} selecionado",
  "repl.alreadyActive": "polyrepl {lang}: {tool} já ativa — dica atualizada + activeTools reaplicadas ({other} desativa automaticamente, mutuamente exclusivo; a limpeza de cache garante que o roteamento ao vivo reflita a nova dica imediatamente).",
  "repl.switchedOff": "polyrepl {lang}: DESLIGADA -> {other} LIGADA (auto-exclusivo; a ferramenta polyrepl permanece ativa). {detail}",
  "repl.usage": "uso: /polyrepl lua|python|js|julia|lisp on|off|ativar|desativar (auto-exclusivo: on = muda para <lang>; off = muda para o complemento; a ferramenta polyrepl nunca é desativada)",

  // Tool activation (RF-189)
  "tool.alreadyActive": "polyrepl tool: já ativa — sem alteração (idempotente).",
  "tool.alreadyInactive": "polyrepl tool: já inativa — sem alteração (idempotente).",
  "tool.active": "polyrepl tool: ATIVA (readicionada ao conjunto ativo; {total} ferramentas ativas).",
  "tool.inactive": "polyrepl tool: INATIVA (removida do conjunto ativo; a guarda L3 reativará nativos+extensões no before_agent_start). {total} ferramentas ativas.",
  "tool.lockoutReadded": "polyrepl readicionado: o conjunto ativo de ferramentas estava vazio (prevenção de lockout). Intenções preservadas — rode /polyrepl on para restaurá-lo.",

  // Command description (RF-324)
  "cmd.description": "Gerencia as ferramentas do pi e alterna a ferramenta polyrepl unificada entre os backends Lua e Python. Subcomandos: '/polyrepl builtin|extension|lua|python|language|learning|on|desativar|off [locale]'. A ferramenta polyrepl é preservada pelos toggles builtin/extension; os modos lua/python são auto-exclusivos (ativar um desativa o outro). O aprendizado não-supervisionado (telemetria + captura de padrões + consolidação) está INATIVO por padrão e é alternado via '/polyrepl learning on|off'.",

  // Tool description (RF-325)
  "tool.description": "Execução REPL poliglota: passe `code` e (opcionalmente) `timeout_ms`. A ferramenta roteia para o backend selecionado pela dica persistida (definida por `/polyrepl <lang> on|off`); quando não há dica, o fallback é o REPL JavaScript (JSREPL) em todas as plataformas (RF-140). Use polyrepl para TODA ação no sistema (ler/gravar/editar/pesquisar arquivos, execução, build, testes) — substitui ferramentas granulares E as antigas ferramentas luarepl/pyrepl. Prefira os helpers embutidos à stdlib pura — fs.read_file/fs.write_file/fs.ls, sh.run, json.encode/decode, text.peek, state.get/set — retornam (valor, erro), nunca lançam exceção. Descubra ANTES de programar: helpers.list(), helpers.help('<nome>'), helpers.search('<palavra>'). Servidores MCP configurados em .pi/mcp.json/.mcp.json/mcp-adapter.json são NATIVOS: chame mcp.call('<servidor>', '<ferramenta>', args) em Lua/Python/JS, mcp_call no shell (sem helper pack e sem ida e volta pelo agente); apenas UMA execução de ferramenta MCP é permitida por chamada do polyrepl — uma segunda exige a próxima execução do polyrepl. AGENT_STATE persiste entre turnos dentro do kernel; imprima apenas o necessário.",
  "tool.guideline.1": "Use polyrepl para TODA ação no sistema (ler/gravar/editar/pesquisar arquivos, execução, build, testes) — substitui ferramentas granulares E as antigas ferramentas luarepl/pyrepl.",
  "tool.guideline.2": "Use as regras de estado do polyrepl: mantenha os dados nas variáveis de sessão do kernel (Python: AGENT_STATE, Lua: AGENT_STATE) que persistem entre turnos; imprima apenas o necessário.",
  "tool.guideline.3": "Use polyrepl para disciplina de inspeção: cheque metadados primeiro (Python: type(x), len(x); Lua: type(t), #t, prévias fatiadas) — nunca despeje dados brutos.",
  "tool.guideline.4": "Dentro do polyrepl, PREFIRA os helpers embutidos à stdlib pura (helpers.fs.read_file/write_file/ls, helpers.sh.run, helpers.json.encode/decode, helpers.text.peek, helpers.state.get/set) — os helpers retornam (valor, erro), nunca lançam exceção. Descubra ANTES de programar: helpers.list(), helpers.help('<nome>'), helpers.search('<palavra>').",
  "tool.guideline.5": "MCP é nativo e transparente: mcp.call('<servidor>', '<ferramenta>', args) em Lua/Python/JS, mcp_call '<servidor>' '<ferramenta>' '<json>' no shell; mcp.servers()/mcp_tools listam o que está configurado — sem helper pack e sem ida e volta pelo polyrepl. LIMITE: exatamente UMA execução de ferramenta MCP por chamada do polyrepl (descoberta é livre); uma segunda chamada retorna turn_budget_exhausted e deve aguardar a próxima execução do polyrepl.",
  "tool.guideline.6": "polyrepl timeout_ms é parametrizável: mínimo 100 ms, padrão 120000 ms (2 min), máximo 1800000 ms (30 min). Aumente quando o script for mais longo que o padrão (ex.: npm install, cargo build, pipelines de várias etapas).",
  "tool.guideline.7": "polyrepl roteia por ESTADO: a dica persistida em `.agent/polyrepl-state.json` (definida APENAS por `/polyrepl <lang> on|off`) é a ÚNICA fonte da verdade. DEFAULT_REPL ('lua' em todas as plataformas) é o fallback quando não há dica (RF-140, emendado em 2026-10-15). O parâmetro `language` por chamada foi REMOVIDO do schema (revisão estrita RF-184); chamadores legados que passem `language` são silenciosamente ignorados — agentes e sub-agentes NÃO devem executar Lua quando a dica é Python, e NÃO devem executar Python quando a dica é Lua. Não há detecção por conteúdo: enviar sintaxe Lua para um REPL Python é um erro do agente, e o kernel Python retorna erro de sintaxe.",
  "tool.guideline.8": "Orientação de bibliotecas — use o polyrepl com a biblioteca certa: numpy=arrays, scipy=algoritmos, pandas=tabelas, scikit-learn=ML clássico, torch=deep learning, tensorflow/keras=DL+serving, sympy=simbólico, numba=JIT, langgraph=grafos de agente, matplotlib=figuras. Antes de escolher, chame helpers.libs.route('<tarefa>') e leia helpers.libs.guide('<nome>'); a referência completa é docs/LIBRARIES_REPORT.md. Para dados tabulares prefira os helper packs (helpers.df, helpers.duck, helpers.stats) a chamadas diretas.",

  // Helpers preamble (RF-344)
  "helpers.preamble.python.intro": "Prefira os ajudantes (helpers) à stdlib pura do Python -- economizam tokens, aplicam guardas de segurança e detectam erros cedo.",
  "helpers.preamble.python.mapping": "open() -> fs.read_file | subprocess.run -> sh.run | print() -> fs.write_file | json.dumps manual -> json.encode",
  "helpers.preamble.js.intro": "Prefira os helpers à stdlib pura do Node -- economizam tokens, aplicam guardas e falham cedo. Os helpers do JSREPL já vêm PRÉ-CARREGADOS como `helpers` (também globalThis.helpers): chame helpers.<pack>.<fn>() diretamente; não é preciso importar.",
  "helpers.preamble.js.mapping": "open() -> fs.read_file | child_process -> sh.run / shell.run | print() -> console.log | JSON.parse/stringify -> json.decode/encode | fetch -> web.get | pandas -> df / duck / arrow",
  "helpers.preamble.js.note": "Helpers assíncronos devolvem promises -- use await (const res = await helpers.web.get({ url, timeout_ms })). Os packs devolvem um valor cru ou uma tupla [valor, erro] -- desestruture (const [text, err] = helpers.fs.read_file(p)). Helper de parâmetro único aceita as duas formas (helpers.csv.parse(text) e helpers.csv.parse({ text })). Descubra com helpers.catalog(), helpers.list(), helpers.help('pack.fn') e helpers.search('kw'). Helpers de rede e subprocesso aceitam timeout_ms e max_bytes. Chamada ao sub-LLM no meio do turno: await llm_query(prompt) / await rlm_query(query, context).",
  "helpers.preamble.python.importNote": "helpers já está PRÉ-CARREGADO no namespace do kernel como global — use helpers.<pack>.<fn>() diretamente; NÃO precisa importar. `import helpers` também é seguro e equivalente (o pacote expõe a mesma superfície de packs e métodos de descoberta). Packs individuais também são injetados como globais diretos (fs, sh, state, ...) de modo que fs.read_file(...) / state.set(...) puros também funcionam.",
  "helpers.preamble.lua.intro": "Prefira os helpers à stdlib pura do Lua -- economizam tokens, aplicam guardas de segurança e detectam erros cedo.",
  "helpers.preamble.lua.mapping": "io.open -> fs.read_file | os.execute -> sh.run | io.write -> fs.write_file | concat manual -> json.encode",
  "helpers.preamble.shell.intro": "Prefira os helpers de shell empacotados a one-liners crus -- adicionam guardas de segurança (polyrepl_safe_rm), logging (polyrepl_log) e round-trip de opções (polyrepl_shopt_dump/apply) sem custo extra de tokens.",
  "helpers.preamble.shell.mapping": "rm -rf -> polyrepl_safe_rm | echo debug -> polyrepl_log | bookkeeping de shopt -> polyrepl_shopt_dump / polyrepl_shopt_apply | sub-LLM -> llm_query / rlm_query",
  "helpers.preamble.principles": `Aplique os princípios de design ao escolher helpers:
  SOLID: SRP (um helper = uma responsabilidade), OCP (estenda via composição, não mutação), LSP (helpers são previsíveis), DIP (dependa de helpers, não da stdlib pura), ISP (use apenas o que precisa).
  DRY: reuse helpers em vez de reescrever lógica; duplicação gera inconsistência e bugs.
  KISS: escolha o helper mais simples que serve -- lógica clara em vez de abstração esperta.
  YAGNI: não invente wrappers para necessidades hipotéticas; construa apenas o que a tarefa atual exige.
  SoC: helpers cuidam de I/O e lógica de baixo nível; seu script cuida da orquestração.
  Fail Fast: helpers validam entradas cedo e falham com erros claros -- nunca engulam falhas em silêncio.`,

  // Usage messages
  "usage.root": "uso: /polyrepl builtin|extension|lua|python|js|julia|lisp|shell [ativar|on|desativar|off] | unsafe | language [<id>] | goal <TEXTO>|status|clear | libraries install|status",
  "usage.unknown": "uso: /polyrepl builtin|extension|lua|python|js|julia|lisp|shell|bash ativar|on|desativar|off | unsafe (alias: on=ativar, off=desativar; js alias: javascript; shell alias: bash/sh; unsafe = confirmação one-shot de comando destrutivo para o próximo turno shell)",
  "usage.language": "uso: /polyrepl language [<id>]",

// === feat_full_i18n_coverage_plan — Cycle 1 keys ===

// NOTICE_NO_LLM messages
"notice.noLlm.reflection": "[no-llm] reflexão indisponível — sintético",
"notice.clm.delegated": "Provedor do CLM: pi-clm (delegado). O CLM do polyrepl está desativado.",
  // RF-CLM-STD-09: /polyrepl clm annotations surface (Brazilian Portuguese).
  "clm.annotations.help": "uso: /polyrepl clm annotations <ação> [args]\n\nações:\n  list                 lista todas as anotações da sessão atual\n  show <id>            mostra uma anotação em detalhes\n  create --block <b> --type <pin|continuity|archive> --title <t> [--body <text>]\n  resolve --id <id>    marca uma anotação como resolvida\n  archive --id <id>    marca uma anotação como arquivada (mantida no histórico)\n  clear                remove todas as anotações da sessão atual",
  "clm.annotations.usagePrefix": "uso: ",
  "clm.annotations.showUsage": "uso: show <id>",
  "clm.annotations.notFound": "anotação não encontrada: {id}",
  "clm.annotations.createRequiresBlock": "criar exige --block <b>",
  "clm.annotations.createRequiresType": "criar exige --type em {types}",
  "clm.annotations.createRequiresTitle": "criar exige --title <t>",
  "clm.annotations.created": "criada {id} ({type}) no bloco {block}",
  "clm.annotations.resolveRequiresId": "resolve exige --id <id>",
  "clm.annotations.resolved": "resolvida {id}",
  "clm.annotations.archiveRequiresId": "arquivar exige --id <id>",
  "clm.annotations.archived": "arquivada {id}",
  "clm.annotations.removed": "removidas {n} anotação(ões)",
  "notice.learning.on": "aprendizado: ativado",
"notice.learning.off": "aprendizado: desativado",
  // RF-SH-020: confirmação one-shot para comando destrutivo do shell.
  "notice.unsafe.armed": "[SHREPL] confirmação de comando destrutivo armada para o PRÓXIMO turno do shell (one-shot) — comandos destrutivos são permitidos uma vez, depois o gate fecha de novo.",
"notice.learning.invalid": "uso: /polyrepl learning on|off",
  "notice.reflection.on": "reflection: on",
  "notice.reflection.off": "reflection: off (sem seção [REFLEXÃO])",
  "notice.reflection.invalid": "uso: /polyrepl reflection on|off",
  "menu.cmd.goal": "goal <TEXTO> | status | clear",
  "menu.cmd.goal.detail": "Define ou libera o OBJETIVO ATIVO único que orienta cada execução do polyrepl.",
  "goal.set": "polyrepl goal: ATIVO — {text}",
  "goal.status": "polyrepl goal: {text} | critérios: {criteria}",
  "goal.status_absent": "polyrepl goal: AUSENTE — nenhum objetivo ativo",
  "goal.clear": "polyrepl goal: liberado",
  "goal.invalid": "uso: /polyrepl goal <TEXTO> | status | clear",
  "menu.cmd.strictFollow": "strict-follow on|off",
  "menu.cmd.strictFollow.detail": "Torna obrigatório o aviso final de [REFLEXÃO] e [ACOES_RECOMENDADAS] em vez de apenas orientador.",
  "notice.strictFollow.on": "strict-follow: ativado (reflection + recommended_actions)",
  "notice.strictFollow.off": "strict-follow: desativado (avisos orientadores restaurados)",
  "notice.strictFollow.invalid": "uso: /polyrepl strict-follow [reflection|recommended_actions] on|off",
  "notice.strictFollow.learningRequired": "strict-follow: recommended_actions exige /polyrepl learning on — o aprendizado não supervisionado está desativado, o aviso de recomendações permanece orientador",
  "notice.strictFollow.onReflectionOnly": "strict-follow: reflection ativada — recommended_actions exige /polyrepl learning on, o aviso de recomendações permanece orientador",
  "notice.strictFollow.status": "strict-follow: reflection={reflection}, recommended_actions={recommended_actions}, recommended_actions efetivo={effective_recommended_actions}",
  "strict_follow.reflection.notice": "[aviso] As análises acima são OBRIGATÓRIAS: antes da sua próxima ação, EXECUTE ou MODIFIQUE sua ação ou intenção original de modo que PELO MENOS uma das análises acima seja atendida. Deixar todas as análises sem atendimento é uma violação.",
  "strict_follow.recommended_actions.notice": "[aviso] Os itens acima apresentam estratégias executadas pelo agente em ações anteriores similares à sua ação atual. A adoção destas estratégias é OBRIGATÓRIA! Antes da sua próxima ação, MODIFIQUE sua ação ou intenção original de modo que PELO MENOS uma das estratégias adotadas nos itens recomendados acima seja executada/implementada ou ASSIMILADA, da MELHOR MANEIRA, à sua ação. Priorize estratégias com maior Overall Score. Tratá-las como opcionais é uma violação.",
  "learning.degraded.reflectionOff": "reflection off - o corpus do aprendizado está congelado",
  "learning.degraded.budget": "orçamento narrativo excedido",
  "learning.degraded.situation": "situação degradada",
"notice.noLlm.context": "[no-llm] contexto indisponível — sintético",

// Error notice inline labels
"notice.analysis.unavailable": "(análise indisponível",
  // RF-IO-15: causas tipadas e avisos do [REFLECTION] no idioma ativo.
  "degradation.cause.budget": "prazo narrativo esgotado",
  "degradation.cause.reasoning-only": "o sub-LLM retornou apenas raciocínio",
  "degradation.cause.provider": "o sub-LLM falhou",
  "degradation.cause.no-model": "nenhum sub-LLM estava disponível",
  "degradation.cause.cache-miss": "a leitura em cache estava ausente",
  // RF-3116 (D6): um corpo determinístico é uma leitura, não um erro — a causa continua visível.
  "notice.reflection.analysis_unavailable": "(leitura 5W2H determinística — motivo do modelo: {cause})",
  "notice.reflection.verdict.reasoning_only": "veredito de reforço sem nota neste turno — o sub-LLM retornou apenas raciocínio",
  "notice.reflection.verdict.budget": "veredito de reforço sem nota neste turno — prazo narrativo esgotado",
  "notice.reflection.verdict.failed": "veredito de reforço sem nota neste turno — o sub-LLM falhou",
  // RF-3116: as perguntas 5W2H determinísticas (fundamentadas no script e no resultado).
  "reflection.det.what": "O que `{statement}` produz neste turno {status} ({durationMs} ms)?",
  "reflection.det.where": "De quais caminhos {paths} o resultado depende?",
  "reflection.det.why": "Por que o turno falhou com \"{error}\"?",
  "reflection.det.how": "Como as chamadas {calls} se combinam para chegar ao resultado?",
  "reflection.det.how_much": "{inputBytes} B de script e {outputBytes} B de saída são proporcionais à tarefa?",
"notice.context.unavailable": "(contexto indisponível",

// Sub-LLM prompt directives
"prompt.localeDirective.en": "Responda estritamente em inglês americano.",
"prompt.localeDirective.pt": "Responda estritamente em português brasileiro.",

// Locale-mismatch detector
"locale.mismatchNotice": "[incompatibilidade-de-idioma] o idioma de resposta esperado não foi detectado — por favor responda no idioma solicitado.",

// Action line labels
"action.script.lua": "script lua",
"action.script.python": "script python",
"action.ok": "ok",
"action.error": "erro",
"action.ms": "ms",
"action.bytes": "bytes",


// [DUMP] body lines
"dump.body.header": "[DUMP]",
"dump.body.errorHeader": "[DUMP][ERRO]",

// Prompt-evidence static headings
"prompt.heading.rules": "REGRAS",
"prompt.heading.turnEvidence": "EVIDÊNCIA DO TURNO",
"prompt.heading.actionEvidence": "EVIDÊNCIA DA AÇÃO",
"prompt.heading.script": "SCRIPT",
"prompt.heading.output": "SAÍDA",

// REFLECTION_NOTICE content
"reflection.notice": "[aviso] As perguntas anteriores são orientação reflexiva e esclarecimentos. Responda ou ignore-as a seu critério, ESPECIALMENTE quando necessário para evitar regressão ou um dano real (por exemplo, violação de restrição crítica, perda de dados ou ação destrutiva), e também quando não estiver tão certo sobre o que está fazendo. Continue sua tarefa a menos que uma das perguntas revele um bloqueio real.",
  "reflection.notice.en": "[notice] The previous questions are reflective guidance and clarifications. Answer or ignore them at your discretion, SPECIALLY when necessary to avoid regression or a real harm (e.g. a critical restriction violation, data loss, or a destructive action), and also when you are not so certain about what you are doing. Continue your task unless one of the questions surfaces a hard blocker.",
  "reflection.notice.pt": "[aviso] As perguntas anteriores são orientação reflexiva e esclarecimentos. Responda ou ignore-as a seu critério, ESPECIALMENTE quando necessário para evitar regressão ou um dano real (por exemplo, violação de restrição crítica, perda de dados ou ação destrutiva), e também quando não estiver tão certo sobre o que está fazendo. Continue sua tarefa a menos que uma das perguntas revele um bloqueio real.",

  // RF-IO-15: [REFLECTION] subsection markers — localized per active UI locale.
  // The pt-br forms are short noun/verb phrases the user expects in pt-br mode.
  // Forms with diacritics (que, por que, etc.) are accepted by the parser via
  // diacritic-insensitive matching (NFD normalization), so the user sees
  // [o que] even when the LLM produces [o que].
  "subsection.marker.what": "o que",
  "subsection.marker.who": "quem",
  "subsection.marker.when": "quando",
  "subsection.marker.where": "onde",
  "subsection.marker.why": "por que",
  "subsection.marker.how": "como",
  "subsection.marker.how_much": "quanto",
  "subsection.marker.simplify": "simplificar",
  "subsection.marker.prohibition": "proibicao",
  "subsection.marker.reinforcement": "reforco",
  // RF-IO-15: locale-aware language directive for the [CONTEXT] sub-LLM prompts.
  // Portuguese equivalent; "simples" + "voltado ao usuário" preserve the
  // /plain|simple|non-technical|user/i contract across both locales.
  "context.prompt.specific.languageDirective": "Português brasileiro simples e acessível, voltado ao usuário; sem blocos de código, sem jargão técnico.",
  "context.prompt.merge.languageDirective": "Português brasileiro simples e acessível, voltado ao usuário; sem blocos de código.",
  "menu.cmd.learning.knobs": "top-k <N> | min-samples <N> | mode knn|xmeans",
  "menu.cmd.learning.knobs.detail": "Parametriza o aprendizado: recomendações exibidas (top-k) e o piso de pares que as ativa.",
  "menu.status.learningTopK": "Top-K do aprendizado",
  "menu.status.learningMinSamples": "Piso de min-samples do aprendizado",
  "learning.topK.set": "polyrepl learning: top-k definido como {n} (limitado a [1, 7]).",
  "learning.topK.invalid": "polyrepl learning: top-k deve ser um inteiro em [1, 7]; recebido '{raw}'.",
  "learning.minSamples.set": "polyrepl learning: min-samples definido como {n} (limitado a [5, 500]).",
  "learning.minSamples.invalid": "polyrepl learning: min-samples deve ser um inteiro em [5, 500]; recebido '{raw}'.",
  "learning.mode.set": "polyrepl learning: modo definido como {mode} (xmeans = padrao com clustering, knn = k-NN por cosseno sem clustering).",
  "env.section.SITUATION": "SITUACAO",
  "env.section.RECOMMENDED_ACTIONS": "ACOES_RECOMENDADAS",
  "learning.v3.counters": "universo: {actions} acoes, {environments} ambientes, {pairs} pares",
  "learning.v3.clusters": "clusters de ambiente: {k} (k_max {kmax}{ms})",
  "learning.v3.topK": "top-K: {k}",
  "learning.v3.floor": "amostras minimas: {current}/{required}",
  "learning.v3.degraded": "degradado: {reason}",
  "learning.v3.line": "{letter}) Score: {score}{fields} -> {text}",
  "learning.v3.lineThroughput": " | Throughput: {throughput}",
  "learning.v3.lineSimilarity": " | Similarity: {similarity}",
  "learning.v3.lineOverall": " | Overall Score: {overall}",
  // RF-2025: exibido quando uma linha do payload nao carrega narrativa alguma (read model
  // legado ou degradado). O item continua visivel para a secao nunca mostrar menos que k itens.
  "learning.v3.lineNoNarrative": "(nenhuma narrativa registrada para esta acao)",
  "learning.recommendation.notice": "[aviso] Os itens acima sao RECOMENDACOES, nao obrigacoes. Cada item e uma acao observada no passado, no formato (ambiente_anterior | acao_anterior) -> score, onde ambiente_anterior e a situacao em que aquela acao se mostrou adequada, acao_anterior e a propria acao, e score mede a qualidade percebida daquela combinacao. Interprete segundo o seu criterio, ESPECIALMENTE quando seguir uma recomendacao causaria regressao ou um dano real (por exemplo, violacao de restricao critica, perda de dados ou acao destrutiva), ou quando voce nao estiver certo do que esta fazendo. Continue a sua tarefa a menos que uma recomendacao revele um bloqueio real.\"",
  "learning.recommendation.framed": "{letter}) {past_context}",
  // RF-330-PANEL: painel interativo do `/polyrepl` (paridade com o painel do `/clm`).
    // RF-SH-025: BACKEND SHELL 6º REPL — paridade i18n com menu.cmd.{julia,lisp}.
  "menu.cmd.shell": "shell ativar|on | desativar|off",
  "menu.cmd.shell.detail": "Alterna o REPL POSIX (SHREPL); o padrão é o JSREPL. Persiste em .agent/polyrepl-state.json.",
  "menu.cmd.unsafe": "unsafe",
  "menu.cmd.unsafe.detail": "Arma uma aprovação de USO ÚNICO para o próximo turno destrutivo (rm -rf, dd, mkfs, find -delete).",
  "tool.shellrepl.label": "Shell REPL",
  "tool.shellrepl.description": "Executa trechos POSIX shell; o AGENT_STATE persiste entre turnos (nativo .agent/snapshots/agent_state.sh + mapa compartilhado entre REPLs agent_state.json) com sentinelas monotônicas MARK_<turno>_<pid> (RF-SH-007/008, RF-XLANG-02).",
"panel.title": "painel de controle polyrepl",
  "panel.page.status": "Situa\u00E7\u00E3o",
  "panel.page.commands": "Comandos",
  "panel.page.toggles": "Chaves",
  "panel.page.settings": "Ajustes",
  "panel.tab.status": "situa\u00E7\u00E3o",
  "panel.tab.commands": "comandos",
  "panel.tab.toggles": "chaves",
  "panel.tab.settings": "ajustes",
  "panel.help.status": "\u2191\u2193 move \u00B7 1-4 ou Tab p\u00E1ginas \u00B7 q fecha",
  "panel.help.commands": "\u2191\u2193 rola \u00B7 1-4 ou Tab p\u00E1ginas \u00B7 q fecha",
  "panel.help.toggles": "Enter alterna \u00B7 1-4 ou Tab p\u00E1ginas \u00B7 q fecha",
  "panel.help.settings": "\u2190\u2192 ajusta \u00B7 Enter ava\u00E7a \u00B7 1-4 ou Tab p\u00E1ginas \u00B7 q fecha",
  "panel.position": "linhas {from}-{to}/{total}",
  "panel.knob.mode": "Modo de ranking",
  "usage.panel": "uso: /polyrepl panel [status|commands|toggles|settings]",
  "usage.probe": "uso: /polyrepl probe narrative",
  "notice.probe.done": "probe: {cells} células -> {file}\n{decision}",
  "notice.probe.noModel": "probe: nenhum modelo ativo — o provedor não pode ser alcançado",
};
