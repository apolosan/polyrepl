// RF-78: LuaBackend — the Lua-specific contracts extracted VERBATIM from the
// legacy session module (plan §4.2, BC-6). Refactor-only: every string below
// reproduces the historical behavior byte-identically; the legacy suite stays
// untouched and green.
import { discoverInterpreter } from "./interpreter.js";
import { getPolyreplVersion } from "../version.js";
import type {
  BackendDiscovery,
  DiscoverOpts,
  DumpOpts,
  GlobalsInput,
  InterpreterBackend,
  PreambleOpts,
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
    return (
      `LUAREPL_PROJECT_ROOT = ${luaQ(opts.projectRoot)}\n` +
      `LUAREPL_MCP_BRIDGE = ${luaQ(JSON.stringify(opts.execPath) + " " + JSON.stringify(opts.bridgePath))}` +
      `LUAREPL_HELPERS_DIR = ${luaQ(opts.helpersDir)}`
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

  dumpSnippet(snapshotPath: string, nonce: string, opts?: DumpOpts): string {
    const escPath = snapshotPath.replace(/[[\]]/g, "");
    const escJson = opts?.jsonPath ? opts.jsonPath.replace(/[[\]]/g, "") : null;
    // RF-95: optionally write the canonical JSON inline. `json` is the helpers/json
    // global loaded into the Lua session at boot; it carries json.encode. We guard
    // with type checks so a helpers load failure never aborts the dump.
    const jsonLine = escJson
      ? `local __jf=io.open([==[${escJson}]==],"w");if __jf then local __ok,__js=pcall(json.encode,AGENT_STATE);if __ok then __jf:write(__js) end __jf:close() end;`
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

