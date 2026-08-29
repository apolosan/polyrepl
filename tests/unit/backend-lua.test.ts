// RF-78 (M3a): LuaBackend contract — the extracted backend must reproduce the
// historical Lua session behavior byte-identically (plan §4.2/BC-6).
import { describe, expect, it } from "vitest";
import { LuaBackend } from "../../src/repl/backend-lua.js";

const PREAMBLE_FIXTURE = `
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

describe("LuaBackend (RF-78)", () => {
  it("RF-78: preamble reproduces the historical Lua session preamble byte-identically", () => {
    expect(new LuaBackend().preamble()).toBe(PREAMBLE_FIXTURE);
  });

  it("RF-78: dumpSnippet embeds path, nonce and the AGENT_STATE key-report return lines", () => {
    const snippet = new LuaBackend().dumpSnippet("/p/.agent/snapshots/agent_state.lua", "deadbeef");
    expect(snippet).toContain("<<LUAREPL:deadbeef:OK>>");
    expect(snippet).toContain("LUAREPL_DUMP([==[/p/.agent/snapshots/agent_state.lua]==])");
    expect(snippet).toContain("<<LUAREPL_RET>>");
  });

  it("RF-78: restoreSnippet wraps loadfile in pcall with hex ERR reporting on failure", () => {
    const snippet = new LuaBackend().restoreSnippet("/p/.agent/snapshots/agent_state.lua", "cafe01");
    expect(snippet).toContain("loadfile([==[/p/.agent/snapshots/agent_state.lua]==])");
    expect(snippet).toContain("pcall(__f)");
    expect(snippet).toContain("LUAREPL_HEX(\"restore: loadfile failed\")");
    expect(snippet).toContain("<<LUAREPL:cafe01:OK>>");
  });

  it("RF-78: discover honors overrideBin first, then priority-list probing (RF-08 parity)", async () => {
    const backend = new LuaBackend();
    await expect(backend.discover({ overrideBin: "/opt/lua54" })).resolves.toEqual({ bin: "/opt/lua54", version: "" });
    const probe = async () => ({ "lua5.5": false, "lua5.4": true, "lua5.3": false } as Record<string, boolean>);
    await expect(backend.discover({ probe })).resolves.toEqual({ bin: "lua5.4", version: "" });
    await expect(backend.discover({ probe: async () => ({}) })).rejects.toThrow(/lua/i);
  });

  it("RF-78: static contract — language, spawn args, snapshot file name, env line", () => {
    const backend = new LuaBackend();
    expect(backend.language).toBe("lua");
    expect(backend.spawnArgs()).toEqual(["-i"]);
    expect(backend.snapshotFileName()).toBe("agent_state.lua");
    expect(backend.envLine({ version: "Lua 5.5.1", bin: "lua5.5", polyrepl: "0.4.0" }))
      .toBe("lua=Lua 5.5.1 rep=lua5.5 -i polyrepl=0.4.0");
  });

  it("RF-78: helpersLoadChunk probes the fence level starting at level 1 (legacy semantics)", () => {
    // The level probe checks the CURRENT level before advancing: a source
    // containing only a higher-level fence never matches level 1, so the level
    // stays at 1 and the chunk uses the level-1 brackets.
    const chunk = new LuaBackend().helpersLoadChunk("local x = 1\n-- fence ]=] present\n");
    expect(chunk).toContain("assert(LUAREPL_LOADFN([==[");
    expect(chunk).toContain("]==], \"@helpers.lua\"))()");
  });

  it("RF-78: buildGlobalsChunk escapes project root, double-JSON-quoted bridge command and helpers dir", () => {
    const g = new LuaBackend().buildGlobalsChunk({
      projectRoot: "/home/u/p",
      execPath: "/usr/bin/node",
      bridgePath: "/home/u/p/src/lua/mcp-bridge.mjs",
      helpersDir: "/home/u/p/src/lua/helpers/",
    });
    expect(g).toContain('LUAREPL_PROJECT_ROOT = "/home/u/p"');
    // The bridge command is JSON.stringify(exec) + " " + JSON.stringify(bridge)
    // and THEN luaQ-escaped — the surrounding JSON quotes are part of the value
    // (historical byte-parity; no newline between the globals assignments).
    const expectedBridge = 'LUAREPL_MCP_BRIDGE = ' +
      JSON.stringify(JSON.stringify("/usr/bin/node") + " " + JSON.stringify("/home/u/p/src/lua/mcp-bridge.mjs"));
    expect(g).toContain(expectedBridge);
    expect(g).toContain('LUAREPL_HELPERS_DIR = "/home/u/p/src/lua/helpers/"');
  });
});
