// RF-78: LuaBackend — the Lua-specific contracts extracted VERBATIM from the
// legacy session module (plan §4.2, BC-6). Refactor-only: every string below
// reproduces the historical behavior byte-identically; the legacy suite stays
// untouched and green.
import { discoverInterpreter } from "./interpreter.js";
import type {
  BackendDiscovery,
  DiscoverOpts,
  DumpOpts,
  GlobalsInput,
  InterpreterBackend,
  RestoreOpts,
  SpawnCtx,
} from "./backend.js";
import {
  buildHostCallTurnChunk as luaHostCallChunk,
  buildHostResumeChunk as luaResumeChunk,
  buildTurnChunk as luaTurnChunk,
} from "./turnchunk.js";

// Legacy session INIT_PREAMBLE — moved unchanged.
const LUA_INIT_PREAMBLE = `
LUAREPL_LOADFN = loadstring or load
LUAREPL_HEX = function(s)
  return (s:gsub(".", function(c) return string.format("%02x", c:byte()) end))
end
AGENT_STATE = AGENT_STATE or {}
LUAREPL_DUMP = function(p)
  local function ser(v, d)
    local t = type(v)
    if t == "string" then return string.format("%q", v)
    elseif t == "number" or t == "boolean" then return tostring(v)
    elseif t == "table" and d < 32 then
      local parts = {}
      for k, vv in pairs(v) do
        parts[#parts + 1] = "[" .. ser(k, d + 1) .. "]=" .. ser(vv, d + 1)
      end
      return "{" .. table.concat(parts, ",") .. "}"
    else
      return "nil"
    end
  end
  local f = io.open(p, "w")
  if not f then return -1 end
  f:write("AGENT_STATE=", ser(AGENT_STATE, 0), "\\n")
  f:close()
  local n = 0
  for _ in pairs(AGENT_STATE) do n = n + 1 end
  return n
end
llm_query = function(prompt, _opts)
  return coroutine.yield({ kind = "llm_query", prompt = tostring(prompt) })
end
rlm_query = function(query, ctx, _opts)
  return coroutine.yield({ kind = "llm_query", prompt = tostring(query) .. "\\n\\n<context>\\n" .. tostring(ctx or "") .. "\\n</context>" })
end
`;

const LUA_MCP_NAMESPACE = `-- RF-NMCP-005: native MCP surface (no helper pack). Every call yields on the
-- host-call channel; the TS side owns configuration, lifecycle and policy.
__polyrepl_native_mcp = {}
__polyrepl_native_mcp._json = function()
  local j = rawget(_G, "json")
  if type(j) ~= "table" or type(j.encode) ~= "function" or type(j.decode) ~= "function" then return nil end
  return j
end
__polyrepl_native_mcp._host = function(op, payload)
  if os.getenv("POLYREPL_MCP") == "0" then return nil, "mcp: native MCP is disabled (POLYREPL_MCP=0)" end
  if not coroutine.isyieldable() then return nil, "mcp: host-call channel is inactive in this turn" end
  local raw = coroutine.yield({ kind = "mcp_" .. op, prompt = payload or "" })
  local j = __polyrepl_native_mcp._json()
  if not j then return nil, "mcp: json helper unavailable" end
  local decoded, err = j.decode(raw)
  if decoded == nil then return nil, err or "mcp: invalid JSON response" end
  return decoded, nil
end
__polyrepl_native_mcp._servers = function()
  local r, e = __polyrepl_native_mcp._host("servers", "")
  if not r then return nil, e end
  return r.servers, nil
end
__polyrepl_native_mcp._tools = function(server)
  local j = __polyrepl_native_mcp._json(); if not j then return nil, "mcp: json helper unavailable" end
  local r, e = __polyrepl_native_mcp._host("tools", j.encode({ server = server }))
  if not r then return nil, e end
  if r.error then return nil, r.error end
  return r.tools, nil
end
__polyrepl_native_mcp._call = function(server, tool, args)
  local j = __polyrepl_native_mcp._json(); if not j then return nil, "mcp: json helper unavailable" end
  local payload = { server = server, tool = tool }
  if type(args) == "table" and next(args) ~= nil then payload.args = args end
  local r, e = __polyrepl_native_mcp._host("call", j.encode(payload))
  if not r then return nil, e end
  if r.ok == false then return nil, r.error end
  return r, nil
end
-- Public aliases: the helper pack replaces servers/tools/call with delegating
-- wrappers that call the PRIVATE implementations above (no recursion).
__polyrepl_native_mcp.servers = __polyrepl_native_mcp._servers
__polyrepl_native_mcp.tools = __polyrepl_native_mcp._tools
__polyrepl_native_mcp.call = __polyrepl_native_mcp._call
mcp = __polyrepl_native_mcp
`;

function luaQ(str: string): string {
  return '"' + str.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r") + '"';
}

export class LuaBackend implements InterpreterBackend {
  readonly language = "lua" as const;

  async discover(opts: DiscoverOpts = {}): Promise<BackendDiscovery> {
    const interp = await discoverInterpreter(
      opts.overrideBin
        ? { envLua: opts.overrideBin }
        : opts.probe
          ? { probe: opts.probe }
          : {},
    );
    return { bin: interp.bin, version: "" };
  }

  spawnArgs(_discovery?: BackendDiscovery, _ctx?: SpawnCtx): string[] {
    return ["-i"];
  }

  preamble(): string {
    return LUA_INIT_PREAMBLE;
  }

  buildGlobalsChunk(opts: GlobalsInput): string {
    // RF-NMCP-005: the native MCP namespace is a PER-SESSION runtime global (the
    // historical preamble stays byte-identical — RF-78). The helper pack
    // delegates to these private implementations when the host-call channel is
    // live; bare sessions keep the bridge implementation.
    return (
      `LUAREPL_PROJECT_ROOT = ${luaQ(opts.projectRoot)}\n` +
      `LUAREPL_HELPERS_DIR = ${luaQ(opts.helpersDir)}` +
      "\n" +
      LUA_MCP_NAMESPACE
    );
  }

  helpersLoadChunk(helpersSource: string): string {
    let level = 1;
    while (helpersSource.includes("]" + "=".repeat(level) + "]")) level++;
    const open = "[" + "=".repeat(level) + "[";
    const close = "]" + "=".repeat(level) + "]";
    return `assert(LUAREPL_LOADFN(${open}\n${helpersSource}\n${close}, "@helpers.lua"))()`;
  }

  snapshotFileName(): string {
    return "agent_state.lua";
  }

  restoreSnippet(snapshotPath: string, nonce: string, opts?: RestoreOpts): string {
    const escPath = snapshotPath.replace(/[[\]]/g, "");
    // RF-95: when opts.jsonPath is provided, prefer the canonical JSON and merge
    // the native snapshot on top (last persist wins per-key). When jsonPath is
    // absent, fall back to the historical loadfile/pcall path (RF-78 byte-identity).
    // NOTE: the snippet body is a SINGLE physical line — semicolons separate
    // statements; real newlines would split io.write() and break the string literal.
    if (opts?.jsonPath) {
      const escJson = opts.jsonPath.replace(/[[\]]/g, "");
      // Block structure (innermost first): for -> if __ok2 -> if __f -> if __nf -> do
      // Each block needs exactly one `end` for clean Lua. Closing order in the
      // emitted script: for-end, if __ok2-end, if __f-end, if __nf-end, do-end.
      const script =
        `do local __jf=io.open([==[${escJson}]==],"r");` +
        `if __jf then local __js=__jf:read("*a");__jf:close();` +
        `local __ok,__dec=pcall(json.decode,__js);` +
        `if __ok and type(__dec)=="table" then AGENT_STATE=__dec end;` +
        `end;` +
        `local __nf=io.open([==[${escPath}]==],"r");` +
        `if __nf then local __src=__nf:read("*a");__nf:close();` +
        `local __stashed;` +
        `if type(AGENT_STATE)=="table" then __stashed={};for k,v in pairs(AGENT_STATE) do __stashed[k]=v end;end;` +
        `local __f,__fe=LUAREPL_LOADFN(__src);` +
        `if __f then local __ok2,__ferr=pcall(__f);` +
        `if __ok2 and type(__stashed)=="table" and type(AGENT_STATE)=="table" then ` +
        `for k,v in pairs(__stashed) do AGENT_STATE[k]=v end;end;end;end;` +
        `io.write("<<LUAREPL:${nonce}:OK>>\\n");` +
        `end`;
      return script;
    }
    // No jsonPath — original RF-78 path (loadfile + pcall + hex ERR).
    return (
      `do local __f=loadfile([==[${escPath}]==]);` +
      `if not __f then io.write("<<LUAREPL:${nonce}:ERR:"..LUAREPL_HEX("restore: loadfile failed")..">>\\n") ` +
      `else local ok,err=pcall(__f);if not ok then io.write("<<LUAREPL:${nonce}:ERR:"..LUAREPL_HEX(tostring(err))..">>\\n") else io.write("<<LUAREPL:${nonce}:OK>>\\n") end end end`
    );
  }

  /** RF-XLANG-05: before each turn the shared map's keys overwrite local copies (latest committed value). */
  sharedRefreshSnippet(jsonPath: string): string {
    const escJson = jsonPath.replace(/[[\]]/g, "");
    return (
      `do local __jf=io.open([==[${escJson}]==],"r");` +
      `if __jf then local __js=__jf:read("*a");__jf:close();` +
      `local __ok,__dec=pcall(json.decode,__js);` +
      `if __ok and type(__dec)=="table" then ` +
      `if __dec.version==1 and type(__dec.data)=="table" and type(__dec.backend)=="string" then __dec=__dec.data end;` +
      `if type(AGENT_STATE)~="table" then AGENT_STATE={} end;` +
      `for k,v in pairs(__dec) do AGENT_STATE[k]=v end end end end`
    );
  }

  dumpSnippet(snapshotPath: string, nonce: string, opts?: DumpOpts): string {
    const escPath = snapshotPath.replace(/[[\]]/g, "");
    const escJson = opts?.jsonPath ? opts.jsonPath.replace(/[[\]]/g, "") : null;
    // The shared exchange file is plain JSON. Merge existing keys before the atomic rename
    // so legacy wrappers and writes from other REPLs do not disappear on an ordinary dump.
    const jsonLine = escJson
      ? `local __path=[==[${escJson}]==];local __lock=__path..".lock";` +
        `local function __shellq(s) return "'"..tostring(s):gsub("'","'\\\"'\\\"'").."'" end;` +
        `local __locked=false;local __started=os.time();while not __locked do ` +
        `local __a,__b,__c=os.execute("mkdir "..__shellq(__lock).." >/dev/null 2>&1");` +
        `if __a==true or __a==0 or __c==0 then __locked=true else ` +
        `os.execute("find "..__shellq(__lock).." -maxdepth 0 -mmin +2 -type d -exec rmdir {} \\\\; >/dev/null 2>&1");` +
        `if os.time()-__started>=15 then break end;os.execute("sleep 0.025");end end;` +
        `if __locked then local __shared={};` +
        `local __old=io.open(__path,"r");if __old then local __raw=__old:read("*a");__old:close();` +
        `local __ok,__v=pcall(json.decode,__raw);if __ok and type(__v)=="table" then ` +
        `if type(__v.version)=="number" and __v.version==1 and type(__v.backend)=="string" and type(__v.created_at)=="string" and type(__v.data)=="table" then __shared=__v.data else __shared=__v end end end;` +
        `for k,v in pairs(__shared) do if AGENT_STATE[k]==nil then AGENT_STATE[k]=v end end;` +
        `local function __clean(v,depth,seen) if depth>32 then return nil end;local t=type(v);` +
        `if t=="string" or t=="boolean" then return v elseif t=="number" then if v==v and v~=math.huge and v~=-math.huge then return v end;return nil ` +
        `elseif t=="table" then if seen[v] then return nil end;seen[v]=true;local out={};` +
        `for k,x in pairs(v) do if type(k)=="string" or (type(k)=="number" and k%1==0) then local c=__clean(x,depth+1,seen);if c~=nil then out[k]=c end end end;seen[v]=nil;return out end;return nil end;` +
        `local __output=__clean(AGENT_STATE,0,{});local __tmp=__path.."."..tostring(os.time()).."."..tostring(math.random(100000,999999))..".tmp";` +
        `local __jf=io.open(__tmp,"w");if __jf then local __ok2,__js=pcall(json.encode,__output);` +
        `if __ok2 then __jf:write(__js);__jf:close();local __ren,__err=os.rename(__tmp,__path);` +
        `if not __ren then os.remove(__tmp) end else __jf:close();os.remove(__tmp) end end;` +
        `os.execute("rmdir "..__shellq(__lock).." >/dev/null 2>&1");end;`
      : "";
    return (
      `do local ks={};for k in pairs(AGENT_STATE or {}) do ks[#ks+1]=tostring(k) end;` +
      `table.sort(ks);local n=(LUAREPL_DUMP and LUAREPL_DUMP([==[${escPath}]==])) or -1;` +
      jsonLine +
      `io.write("<<LUAREPL_RET>>"..LUAREPL_HEX(tostring(#ks)).."\\n");` +
      `io.write("<<LUAREPL_RET>>"..LUAREPL_HEX(table.concat(ks,",")).."\\n");` +
      `io.write("<<LUAREPL_RET>>"..LUAREPL_HEX(tostring(n)).."\\n");` +
      `io.write("<<LUAREPL:${nonce}:OK>>\\n") end`
    );
  }

  buildTurnChunk(code: string, nonce: string): string {
    return luaTurnChunk(code, nonce);
  }

  buildHostCallTurnChunk(script: string, nonce: string): string {
    return luaHostCallChunk(script, nonce);
  }

  buildHostResumeChunk(result: string, nonce: string): string {
    return luaResumeChunk(result, nonce);
  }

  catalogSnippet(): string {
    return "return helpers.catalog()";
  }

  envLine(info: { version: string; bin: string; polyrepl: string }): string {
    // RF-96: the key is "polyrepl" (canonical package version) regardless of backend.
    return `lua=${info.version} rep=${info.bin} -i polyrepl=${info.polyrepl}`;
  }
}

