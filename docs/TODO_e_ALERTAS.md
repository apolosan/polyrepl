# luarepl — TODOs and Alerts

> Living scratchpad of pending todos and observed alerts. Updated as items arise.
> Conventions: `[ ]` open / `[x]` closed / `[~]` in progress. Newest entries on top.

- [ ] luarepl DEACTIVATES tools of other extensions currently installed in pi coding
- [ ] Conduct an HONEST comparative analysis between Lua REPL and IPython
- [ ] /skill:pi-extension-developer-tdd Certo. Desenvolva então na extension a funcionalidade de "helpers". Helpers são funções, módulos ou mecanismos pré-desenvolvidos, que são utilizados pelo agente de IA que invoca luarepl, e que AUXILIAM FORTEMENTE a execução de ações (normalmente ações repetidas) que demandariam a elaboração de scripts Lua específicos por parte do agente. Basicamente é o seguinte, suponha que o agente precisa realizar uma pesquisa na Internet, ler/escrever um arquivo, invocar uma ferramenta MCP (configurada no pi coding, seja em escopo global ou de projeto - .pi/mcp.json), entre outras ações. Você deve:

1. Desenvolver um conjunto de helpers "padrão" a ser utilizado pelo agente de IA
2. Dar conhecimento desse conjunto, de maneira simples, enxuta e sintetizada p/ o agente que for invocar o luarepl e escrever os scripts Lua
3. Possibilitar e GARANTIR que, sempre que um problema como os mencionados anteriormente for detectado, o agente de IA UTILIZE o helper dentro do luarepl
4. Integrar os helpers com o restante das funções/funcionalidades/capacidades já existentes do luarepl de maneira fácil, prática, transparente, otimizada e
inteligente

Para atingir esse objetivo, primeiro você deve LEVANTAR todos os casos de uso possíveis e imagináveis (utilize a skill 'gerador-ideias-brainstorming') para uso dos helpers no luarepl. Depois, você deve enumerar cada um desses casos de uso, escrever/implementar/desenvolver um arcabouço comum de helper p/ todos eles, depois desenvolver cada helper em particular em script Lua 100% REUTILIZÁVEL no luarepl (agnóstico a ambientes, etc), desenvolver e dsponibilizar um mecanismo p/ conhecimento e acesso aos helpers por meio do agente de IA, e finalmente implementar os meios adequados de utilização dos helpers com os parâmetros adequados necessários informados pelo(s) agente(s) de IA.

Entende tudo o que é necessário? Se houver algo importante mas que não foi abordado aqui, considere e implemente p/ viabilizar a funcionalidade requerida.
