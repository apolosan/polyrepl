# MCP via luarepl — Pesquisa de Viabilidade e Guia de Implementação

> **Status**: VIÁVEL e VALIDADO empiricamente (2026-08-26).
> Invocação de ferramentas MCP **exclusivamente via Lua** no luarepl funciona para
> servidores **stdio** (locais) e **Streamable HTTP** (remotos), usando apenas
> `io.popen`/`os.execute` + binários já presentes (`bun`, `curl`, `timeout`).

---

## 1. Questão de Pesquisa (5W2H)

| Dimensão | Resposta |
|----------|----------|
| **What** | Invocar ferramentas MCP configuradas no pi coding a partir de scripts Lua no luarepl |
| **Who** | Agente pi (e operador) em sessões com luarepl como ambiente de execução exclusivo |
| **When** | Sempre que uma tool MCP for necessária sem sair do REPL Lua |
| **Where** | Projeto `/home/einar/Documentos/luarepl` (config local) + config global do agente |
| **Why** | Desbloquear uso de tools MCP (ripgrep, vector-memory, design-patterns, taskmanager, etc.) em fluxos Lua-only |
| **How** | Documento de pesquisa + implementação de referência |
| **How much** | Prova de conceito end-to-end nos dois transports + levantamento de SDKs/CLIs |

## 2. Resumo Executivo

1. O pi coding (upstream) **não inclui MCP embutido** por decisão de design — MCP chega via extensões/pacotes que leem `mcp.json` (Pi.md, seção *Design Principles*).
2. MCP é **JSON-RPC 2.0** sobre transporte. O transporte **stdio** é trivialmente dirigível por shell: o servidor lê mensagens *newline-delimited* de `stdin` e escreve em `stdout`.
3. Lua vanilla (5.5, sem `cjson`/`luasocket`) consegue: escrever requests em arquivo, pipear para o servidor, capturar `stdout` via `io.popen` — **modo batch**. Validado com `initialize`, `tools/list` e `tools/call` reais.
4. Servidores **remotos** (`"type":"remote"`) falam *Streamable HTTP* — alcançáveis com `curl` via `io.popen`. Validado contra `https://mcp.grep.app`.
5. Existem SDKs Lua nativos (`lua-resty-mcp`, `buanzo/lua-mcp`, `lapis-mcp`) e CLIs genéricos (`mcp-cli`, `mcp2cli`) como alternativas — nenhum necessário para o modo batch.

## 3. Fundamentos do Protocolo

### 3.1 Transporte stdio (especificação oficial)

> *"The client launches the MCP server as a subprocess. The server reads JSON-RPC
> messages from stdin and writes JSON-RPC messages to stdout. Messages are
> delimited by newlines, and MUST NOT contain embedded newlines. The server MAY
> write UTF-8 strings to stderr for logging."*
> — modelcontextprotocol.io/specification (transports/stdio)

Consequência: qualquer processo capaz de **escrever linhas JSON no stdin** e **ler
linhas JSON do stdout** de um subprocesso é um cliente MCP funcional.

### 3.2 Handshake mínimo

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"luarepl","version":"0.1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"NOME_DA_TOOL","arguments":{...}}}
```

- `initialize` negocia `protocolVersion` (servidor responde com a sua).
- `notifications/initialized` (sem `id`) **obrigatória** antes de outras chamadas — vários servidores rejeitam requests prematuros.
- Respostas chegam como linhas com o mesmo `id` do request.

### 3.3 Configuração (`mcp.json`)

Localizações encontradas nesta máquina:

| Arquivo | Escopo |
|---------|--------|
| `./.pi/mcp.json` (`/home/einar/Documentos/luarepl/.pi/mcp.json`) | projeto |
| `/root/.pi/agent/mcp.json` | global do agente |
| `/root/.pi/extensions/*/.mcp.json` | extensões |

Formato (chave `mcpServers`):

```json
{
  "mcpServers": {
    "design-patterns": { "command": "bun", "args": [".../mcp-server.js"], "env": { ... } },
    "grep":            { "type": "remote", "url": "https://mcp.grep.app" }
  }
}
```

- **stdio**: `command` + `args` + `env` opcional.
- **remote**: `url` (Streamable HTTP; respostas podem vir como SSE `event: message\ndata: {...}`).

## 4. Evidências Empíricas (executadas nesta sessão, via luarepl)

### 4.1 stdio — `tools/list` + `tools/call` (servidor `design-patterns`, bun)

```
initialize  → {"result":{"protocolVersion":"2024-11-05","serverInfo":{"name":"design-patterns-mcp","version":"0.7.1"}},"id":1}
tools/list  → {"result":{"tools":[{"name":"find_patterns",...}]},"id":2}
tools/call  → {"result":{"content":[{"type":"text","text":"## Total Design Patterns: 710 ..."}]},"id":2}
```

Comando efetivo (Lua → shell):

```lua
local h = io.popen("timeout 25 bun /path/mcp-server.js < /tmp/req.jsonl 2>/dev/null")
local out = h:read("a")  -- respostas JSON-RPC, 1 por linha
h:close()                -- exit 124 esperado (timeout mata servidor persistente)
```

**Notas**:
- Exit `124` = `timeout` matou o servidor após entregar as respostas — **esperado**, não é erro. Servidores stdio são long-lived; o batch encerra quando o timeout expira (ou stdin fecha e o servidor opta por sair).
- `stderr` redirecionado: logs do servidor (ex.: `INFO mcp-server Initializing...`) poluem stderr, nunca stdout.

### 4.2 remote — `initialize` (servidor `grep`, mcp.grep.app)

```lua
local cmd = [[curl -s -m 20 -X POST https://mcp.grep.app
  -H 'Content-Type: application/json'
  -H 'Accept: application/json, text/event-stream'
  -d '<json initialize>']]
```

Resposta (SSE):

```
event: message
data: {"result":{"protocolVersion":"2025-03-26","capabilities":{"tools":{"listChanged":true}},...},"id":1}
```

Header `Accept: application/json, text/event-stream` é **obrigatório** no Streamable HTTP.

## 5. Opções de Implementação

| Critério | A. Batch puro (`io.popen`) | B. Sessão persistente (FIFO+socat) | C. CLI shim (mcp-cli/mcp2cli) | D. SDK Lua nativo |
|----------|---------------------------|------------------------------------|------------------------------|-------------------|
| Dependências extras | nenhuma (bun/node/curl já existem) | `socat` (presente) | binário CLI novo | LuaRocks/OpenResty/fork Lua |
| Complexidade | **baixa** | média/alta | baixa | média |
| Latência por chamada | paga boot do servidor (bun ≈ 1–2 s; `bunx -y` pode baixar pacote) | amortizada (servidor fica vivo) | amortizada (daemon/pool) | baixa |
| Estado do servidor entre chamadas | perdido (OK p/ stateless-on-disk: vector-memory, taskmanager, design-patterns) | mantido | mantido | mantido |
| Fidelidade ao constraint "exclusivamente luarepl" | **total** | total | total (Lua chama CLI) | total |
| Risco | timeout prematuro em servidores lentos | gerenciamento de processo/fifos | ferramental externo a manter | imaturidade dos SDKs |

### Opção A — modo batch (RECOMENDADA para este ambiente)

Cada invocação: escreve N requests JSON-RPC num arquivo, pipea no servidor,
lê stdout até o fim, correlaciona respostas por `id`. Ideal porque:
- os servidores configurados persistem estado **em disco** (SQLite, arquivos), não em memória do processo;
- zero instalação; usa exatamente `command`/`args`/`env` do `mcp.json`.

Mitigações: `timeout` generoso (25–60 s) para servidores com warmup
(`bunx -y` resolve/baixa pacote no 1º run; cache torna runs seguintes rápidos).

### Opção B — sessão persistente

Par de FIFOs + processo em background:

```bash
mkfifo /tmp/mcp.in /tmp/mcp.out
bun server.js < /tmp/mcp.in > /tmp/mcp.out 2>/tmp/mcp.err &
exec 3>/tmp/mcp.in   # mantém stdin aberto
```

Lua escreve requests em `/tmp/mcp.in` e lê respostas de `/tmp/mcp.out`
(com `timeout` + leitura linha-a-linha). Remove custo de boot por chamada.
Custo: ciclo de vida do processo passa a ser responsabilidade do script.

### Opção C — CLI shim

Ferramentas como `philschmid/mcp-cli` ou `Am1n3e/mcp2cli` encapsulam handshake e
pooling: `mcp-cli call <server> <tool> '<json>'`. Lua invocaria via `io.popen`.
Útil se o modo batch mostrar limitações, ao preço de nova dependência.

### Opção D — SDKs Lua nativos (referência, não recomendado aqui)

| Projeto | Natureza | Observação |
|---------|----------|------------|
| `ufownl/lua-resty-mcp` | SDK client+server | exige OpenResty (nginx) — incompatível com Lua 5.5 vanilla do luarepl |
| `buanzo/lua-mcp` | **fork do Lua** com lib `mcp` embutida | substitui o interpretador — invasivo |
| `leafo/lapis-mcp` | servidores MCP em Lua/MoonScript | server-side apenas (não client) |

Nenhum atende "Lua 5.5 vanilla + luarepl" sem mudar o runtime.

## 6. Implementação de Referência (Lua puro, zero deps)

Arquivo sugerido: `mcp.lua` (carregável com `dofile`/`require` no luarepl).

```lua
-- mcp.lua — cliente MCP batch minimalista (stdio + remote), Lua 5.5 vanilla
local M = {}

--=== JSON mínimo (encode/decode) ===--
local json = {}
local esc = {['"']='\\"', ['\\']='\\\\', ['\n']='\\n', ['\r']='\\r', ['\t']='\\t'}
function json.encode(v)
  local t = type(v)
  if t == "nil" then return "null"
  elseif t == "boolean" or t == "number" then return tostring(v)
  elseif t == "string" then return '"' .. v:gsub('[%c"\\]', function(c) return esc[c] or string.format('\\u%04x', c:byte()) end) .. '"'
  elseif t == "table" then
    local isarr = #v > 0 or next(v) == nil
    local parts = {}
    if isarr then
      for _, x in ipairs(v) do parts[#parts+1] = json.encode(x) end
      return "[" .. table.concat(parts, ",") .. "]"
    else
      for k, x in pairs(v) do parts[#parts+1] = json.encode(tostring(k)) .. ":" .. json.encode(x) end
      return "{" .. table.concat(parts, ",") .. "}"
    end
  end
  error("json.encode: tipo não suportado " .. t)
end

function json.decode(s)  -- decoder compacto recursivo
  local pos = 1
  local function ws() while pos <= #s and s:sub(pos,pos):match("%s") do pos = pos + 1 end end
  local function val()
    ws()
    local c = s:sub(pos,pos)
    if c == '"' then
      local i = pos + 1
      local out = {}
      while true do
        local ch = s:sub(i,i)
        if ch == '"' then pos = i + 1; return table.concat(out)
        elseif ch == '\\' then
          local e = s:sub(i+1,i+1)
          if e == 'u' then out[#out+1] = utf8.char(tonumber(s:sub(i+2,i+5),16)); i = i + 6
          else out[#out+1] = ({n='\n',t='\t',r='\r',['"']='"',['\\']='\\',['/']='/'})[e] or e; i = i + 2 end
        else out[#out+1] = ch; i = i + 1 end
      end
    elseif c == '{' then
      local t = {}; pos = pos + 1; ws()
      if s:sub(pos,pos) == '}' then pos = pos + 1; return t end
      while true do
        local k = val(); ws(); pos = pos + 1 -- ':'
        t[k] = val(); ws()
        local d = s:sub(pos,pos); pos = pos + 1
        if d == '}' then return t end
      end
    elseif c == '[' then
      local t = {}; pos = pos + 1; ws()
      if s:sub(pos,pos) == ']' then pos = pos + 1; return t end
      while true do
        t[#t+1] = val(); ws()
        local d = s:sub(pos,pos); pos = pos + 1
        if d == ']' then return t end
      end
    elseif s:sub(pos,pos+3) == "true" then pos = pos + 4; return true
    elseif s:sub(pos,pos+4) == "false" then pos = pos + 5; return false
    elseif s:sub(pos,pos+3) == "null" then pos = pos + 4; return nil
    else
      local num = s:match("^%-?%d+%.?%d*[eE]?[+-]?%d*", pos)
      pos = pos + #num; return tonumber(num)
    end
  end
  return val()
end
M.json = json

--=== carregar config ===--
function M.load_config(path)
  path = path or "./.pi/mcp.json"
  local f = assert(io.open(path)); local raw = f:read("a"); f:close()
  return json.decode(raw).mcpServers
end

--=== cliente stdio batch ===--
-- call(server_cfg, method, params, timeout_s) -> tabela id->result
function M.rpc_stdio(cfg, calls, timeout_s)
  timeout_s = timeout_s or 30
  local lines = {
    json.encode{jsonrpc="2.0", id=1, method="initialize",
      params={protocolVersion="2024-11-05", capabilities={}, clientInfo={name="luarepl", version="0.1"}}},
    json.encode{jsonrpc="2.0", method="notifications/initialized"},
  }
  for i, c in ipairs(calls) do
    lines[#lines+1] = json.encode{jsonrpc="2.0", id=i+1, method=c.method, params=c.params or {}}
  end
  local tmp = os.tmpname()
  local f = assert(io.open(tmp, "w")); f:write(table.concat(lines, "\n"), "\n"); f:close()

  local env = ""
  for k, v in pairs(cfg.env or {}) do env = env .. string.format("%s=%q ", k, v) end
  local cmdline = string.format("%stimeout %d %s %s < %s 2>/dev/null",
    env, timeout_s, cfg.command, table.concat(cfg.args, " "), tmp)
  local h = assert(io.popen(cmdline))
  local out = h:read("a"); h:close(); os.remove(tmp)

  local results = {}
  for line in out:gmatch("[^\n]+") do
    local ok, msg = pcall(json.decode, line)
    if ok and type(msg) == "table" and msg.id then
      results[msg.id] = msg.result or msg.error
    end
  end
  return results
end

--=== atalho: tools/call ===--
function M.call_tool(cfg, tool, args, timeout_s)
  local r = M.rpc_stdio(cfg, {{method="tools/call", params={name=tool, arguments=args or {}}}}, timeout_s)
  return r[2]  -- id 1 = initialize, id 2 = call
end

--=== cliente remote (Streamable HTTP via curl) ===--
function M.rpc_http(url, calls, timeout_s)
  timeout_s = timeout_s or 20
  local results = {}
  for i, c in ipairs(calls) do
    local body = json.encode{jsonrpc="2.0", id=i, method=c.method, params=c.params or {}}
    local tmp = os.tmpname()
    local f = assert(io.open(tmp,"w")); f:write(body); f:close()
    local cmd = string.format(
      [[curl -s -m %d -X POST %q -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' --data-binary @%s]],
      timeout_s, url, tmp)
    local h = io.popen(cmd); local out = h:read("a"); h:close(); os.remove(tmp)
    local data = out:match("data: (%b{})") or out  -- SSE ou JSON puro
    local ok, msg = pcall(json.decode, data)
    if ok and type(msg) == "table" then results[i] = msg.result or msg.error end
  end
  return results
end

return M
```

### Uso no luarepl

```lua
local mcp = dofile("mcp.lua")
local servers = mcp.load_config("./.pi/mcp.json")  -- ou /root/.pi/agent/mcp.json

-- tools/call no servidor local design-patterns (stdio)
local res = mcp.call_tool(servers["design-patterns"], "count_patterns", {includeDetails = true})
print(res.content[1].text)

-- servidor remoto grep.app (HTTP)
local r = mcp.rpc_http(servers.grep.url, {
  {method="initialize", params={protocolVersion="2025-03-26", capabilities={}, clientInfo={name="luarepl",version="0.1"}}},
  {method="tools/list", params={}},
})
```

## 7. Riscos e Trade-offs

- **Boot por chamada (modo batch)**: servidores `bunx -y`/`npx -y` podem demorar na 1ª execução (download). Mitigar com `timeout` ≥ 60 s e preferir paths locais (`bun dist/...`) quando disponíveis.
- **Exit 124 do `timeout`**: comportamento esperado; não tratar como falha — validar pela presença de resposta com `id` correspondente.
- **JSON embutido é mínimo**: não cobre todos os edge cases (unicode surrogate pairs, números exóticos). Para robustez total, instalar `lua-cjson`/`dkjson` via LuaRocks e trocar `M.json`.
- **Sessão/state**: modo batch reinicia o servidor a cada chamada. Correto para os servidores configurados aqui (estado em disco), mas inadequado para servidores com sessão em memória — usar Opção B nesses casos.
- **Remote HTTP**: servidores Streamable HTTP com *sessions* exigem propagar header `Mcp-Session-Id` entre requests; o helper `rpc_http` acima é stateless (suficiente para grep.app, que é anônimo/stateless).
- **`directTools`**: flag específica da extensão MCP do pi (expõe tools sem gateway); irrelevante para o cliente Lua, que fala direto com o servidor.

## 8. Lacunas

- Não testado: notificações server→client (progresso/cancelamento) — modo batch não as consome.
- Não testado: servidores `codebase-state-manager` (`uv run`) e `desktop-commander` (`npx`) via batch — mesmo mecanismo, warmup maior.
- Autenticação OAuth em remotos: fora de escopo (nenhum remoto configurado exige).

## 9. Recomendação

Adotar **Opção A (batch puro)** com o módulo `mcp.lua` da seção 6 como padrão
do projeto para invocação MCP a partir do luarepl. Reservar Opção B para
servidores com sessão em memória; Opção C como fallback ergonomia/CLI.
Próximo passo sugerido: POC persistindo `mcp.lua` no repo + wrapper
`AGENT_STATE.mcp = mcp` no luarepl para reuso entre turnos.

## 10. Referências

1. [MCP Specification — Transports (stdio)](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio) — framing JSON-RPC newline-delimited; autoridade máxima
2. [MCP Specification — Transports (2025-11-25)](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) — stdio + Streamable HTTP
3. [Pi Coding Agent — Pi.md (local)](../../DOCUMENTATION/pi_coding/Pi.md) — *Design Principles*: "intentionally does not include built-in MCP"
4. [ufownl/lua-resty-mcp](https://github.com/ufownl/lua-resty-mcp) — SDK MCP em Lua para OpenResty (client+server)
5. [buanzo/lua-mcp](https://github.com/buanzo/lua-mcp) — fork Lua com biblioteca `mcp` embutida
6. [leafo/lapis-mcp](https://github.com/leafo/lapis-mcp) — servidores MCP em Lua/MoonScript
7. [philschmid/mcp-cli](https://github.com/philschmid/mcp-cli) — CLI single-binary p/ chamar tools MCP do shell
8. [Am1n3e/mcp2cli](https://github.com/Am1n3e/mcp2cli) — MCP→CLI com init/discover
9. [modelcontextprotocol/typescript-sdk](https://github.com/modelcontextprotocol/typescript-sdk) — SDK oficial (referência de comportamento de servidores bun/node)
10. Evidência empírica local (seção 4): `initialize`/`tools/list`/`tools/call` executados via `io.popen` contra `design-patterns` (stdio) e `mcp.grep.app` (HTTP) nesta sessão
