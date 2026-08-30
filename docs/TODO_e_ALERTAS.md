# luarepl — TODOs and Alerts

> Living scratchpad of pending todos and observed alerts. Updated as items arise.
> Conventions: `[ ]` open / `[x]` closed / `[~]` in progress. Newest entries on top.

- [X] luarepl DEACTIVATES tools of other extensions currently installed in pi coding
- [X] Conduct an HONEST comparative analysis between Lua REPL and IPython
- [X] /skill:pi-extension-developer-tdd Certo. Desenvolva então na extension a funcionalidade de "helpers". Helpers são funções, módulos ou mecanismos pré-desenvolvidos, que são utilizados pelo agente de IA que invoca luarepl, e que AUXILIAM FORTEMENTE a execução de ações (normalmente ações repetidas) que demandariam a elaboração de scripts Lua específicos por parte do agente. Basicamente é o seguinte, suponha que o agente precisa realizar uma pesquisa na Internet, ler/escrever um arquivo, invocar uma ferramenta MCP (configurada no pi coding, seja em escopo global ou de projeto - .pi/mcp.json), entre outras ações. Você deve:

1. Desenvolver um conjunto de helpers "padrão" a ser utilizado pelo agente de IA
2. Dar conhecimento desse conjunto, de maneira simples, enxuta e sintetizada p/ o agente que for invocar o luarepl e escrever os scripts Lua
3. Possibilitar e GARANTIR que, sempre que um problema como os mencionados anteriormente for detectado, o agente de IA UTILIZE o helper dentro do luarepl
4. Integrar os helpers com o restante das funções/funcionalidades/capacidades já existentes do luarepl de maneira fácil, prática, transparente, otimizada e
inteligente

Para atingir esse objetivo, primeiro você deve LEVANTAR todos os casos de uso possíveis e imagináveis (utilize a skill 'gerador-ideias-brainstorming') para uso dos helpers no luarepl. Depois, você deve enumerar cada um desses casos de uso, escrever/implementar/desenvolver um arcabouço comum de helper p/ todos eles, depois desenvolver cada helper em particular em script Lua 100% REUTILIZÁVEL no luarepl (agnóstico a ambientes, etc), desenvolver e dsponibilizar um mecanismo p/ conhecimento e acesso aos helpers por meio do agente de IA, e finalmente implementar os meios adequados de utilização dos helpers com os parâmetros adequados necessários informados pelo(s) agente(s) de IA.

Entende tudo o que é necessário? Se houver algo importante mas que não foi abordado aqui, considere e implemente p/ viabilizar a funcionalidade requerida.

- [ ] Por algum motivo, a forma como os helpers de Python são informados (ou importados, etc), em [HELPERS], não está facilitando a utilização pelo agente logo na primeira instrução do polyrepl.

Utilize algo semelhante a:

    import importlib.util
    def load_pack(name):
        spec = importlib.util.spec_from_file_location(name, PYREPL_HELPERS_DIR + name + '.py')
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
        return m

Para importar automaticamente os helpers a fim de que sejam utilizados adequadamente pelo agente no polyrepl

Utilize as melhores estratégias e abordagens, mas apenas certifique-se de que o agente poderá utilizar o helpers de maneira fácil, prática, transparente, direta e com economia de tokens

- [X] Implemente o seguinte mecanismo/workflow/rotina de controle de AGENT_STATE a CADA/TODA execução do REPL (Lua ou Python, é indiferente): 

1. Ao receber a solicitação, e ANTES de executar QUALQUER tipo de ação, o agente (ou subagente - sub-LLM) DEVE OBRIGATORIAMENTE iterar as keys (somente o nome das keys, que são mnemônicos, de acordo com a regra definida; espera-se que essa regra de registro de keys com nome mnemônico não tenha sido desfeita ou invalidada de alguma maneira) do AGENT_STATE a fim de encontrar alguma que se assemelhe ao contexto/assunto/tema da solicitação. Caso haja alguma semelhança, referência, ou simplesmenteo agente reconheça que a key é importante p/ ter informação, o agente irá então recuperar os dados do AGENT_STATE referente a essa key para utilização.

2. Ao final da execução do agente (ou subagente sub-LLM), caso ele sinta a necessidade de registrar/guardar contexto sobre a sua execução, ele fará o registro no AGENT_STATE seguindo o princípio de nome mnemônico de keys (ou seja, o nome das keys reflete a ideia geral do contexto).

3. Ao registrar uma informação no AGENT_STATE, o agente/subagente DEVE OBRIGATORIAMENTE recorrer a um algoritmo de COMPACTAÇÃO de dados, com alto fator de compressão, e com 0 perdas na descompressão SEMPRE que for recuperado. Desta maneira, o estado estará bem preservado e sem peso p/ os agentes. Pesquise e utilize o algoritmo de compressão OTIMIZADO e recomendado p/ este caso. Priorize por: fator de compressão/descompressão; velocidade; e integridade.

4. Considere que, em virtude da mudança de funcionalidade e versão, você precisará LIMPAR completamente o AGENT_STATE atual após concluir essas atualizações.

5. Não esqueça que os agentes/subagentes DEVEM obter as informações do AGENT_STATE já descompactadas pela extension. O agente não deve ter que se preocupar em cuidar de compactar ou descompactar. A extension deve fazer por ele.

6. Lembre-se: os agentes/subagentes estão EXPRESSAMENTE PROIBIDOS de iniciar alguma ação sem antes realizar o passo #1. Os agentes/subagentes podem até não serem obrigados a REGISTRAR estado, mas eles são OBRIGADOS a VERIFICAR no estado se há contexto para sua tarefa.

Se houver alguma dúvida, me pergunte antes de iniciar a implementação.

Q1 - zstd
Q2 - B
Q3 - Inside execute() of luarepl/pyrepl tools
Q4 - Same format both sides
Q5 - Creio que as regras já foram definidas, mas basicamente é usado snake_case com o máximo possível de caracteres (sem ultrapassar o ideal p/ uma key) mas que
identifique mnemonicamente o contexto da informação armazenada. Verifique se já foi definido, mas reforce para valer a regra
Q6 - Hard (wipe). Rode automaticamente (i)
Q7 - Veja, todos os agentes/subagentes (sub-LLMs) DEVEM possuir acesso ao AGENT_SPACE. Trata-se da área comum de todos eles. Todos podem ler e escrever (exceto se
houver concorrência, mas neste caso, veja mecanismos de controle)

- [ ] Seção de código-fonte em ```python ``` exibe marcação ```lua ```:

  [INPUT]

  ```lua
    import json, os, subprocess
    # Discover repo root + entry files via helpers (no direct stdlib where helpers exist)
    root, err = helpers.fs.ls(".", {"max_entries": 200})
    print("ROOT_LIST_ERR:", err)
    print("ROOT_LIST_TYPE:", type(root), "len=", len(root) if hasattr(root,'__len__') else 'n/a')

    # Try a structured repo listing via the helpers' recursive view if available
    try:
        fs_tree = helpers.fs.tree(".", {"max_entries": 400, "max_depth": 6})
        print("TREE_ERR:", fs_tree[1])
        print("TREE_TYPE:", type(fs_tree[0]), "len=", len(fs_tree[0]) if hasattr(fs_tree[0],'__len__') else 'n/a')
        if isinstance(fs_tree[0], list):
            for entry in fs_tree[0][:60]:
                print("  ", entry)
    except Exception as e:
        print("tree() not available:", e)
  ```

  [OUTPUT]

  ```text
    [RUNTIME] AttributeError: module 'framework' has no attribute 'fs'
    ---------------------------------------------------------------------------
    AttributeError                            Traceback (most recent call last)
    Cell In[8], line 3
          1 import json, os, subprocess
          2 # Discover repo root + entry files via helpers (no direct stdlib where helpers exist)
    ----> 3 root, err = helpers.fs.ls(".", {"max_entries": 200})
          4 print("ROOT_LIST_ERR:", err)
          5 print("ROOT_LIST_TYPE:", type(root), "len=", len(root) if hasattr(root,'__len__') else 'n/a')
          6

    AttributeError: module 'framework' has no attribute 'fs'
    [ERROR] [RUNTIME] AttributeError: module 'framework' has no attribute 'fs'
    ---------------------------------------------------------------------------
    AttributeError                            Traceback (most recent call last)
    Cell In[8], line 3
          1 import json, os, subprocess
          2 # Discover repo root + entry files via helpers (no direct stdlib where helpers exist)
    ----> 3 root, err = helpers.fs.ls(".", {"max_entries": 200})
          4 print("ROOT_LIST_ERR:", err)
          5 print("ROOT_LIST_TYPE:", type(root), "len=", len(root) if hasattr(root,'__len__') else 'n/a')
          6

    AttributeError: module 'framework' has no attribute 'fs'
```
---

- Semelhantemente, agente não consegue, DE MANEIRA ALGUMA, utilizar helpers objetiva e diretamente logo na primeira chamada de polyrepl 

---

- [ ] Na seção [REFLECTION], todas as subseções, exceto [reinforcement], devem ser exibidas na forma de PERGUNTAS espontâneas, legítimas e orientadas à solução de problemas relacionados ao contexto, à solicitação do usuário, e às entradas [INPUT] e saídas do agente [OUTPUT]
