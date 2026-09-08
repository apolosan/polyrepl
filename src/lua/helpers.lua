-- helpers.lua — loader for the segmented helper library (RF-33..RF-43)
-- Category files live in helpers/ beside this file (src/lua/helpers, dist/lua/helpers).
-- Pure Lua stdlib; load order: framework -> sh -> fs -> json -> text -> web -> mcp ->
-- state -> time -> path -> vcs -> proc (dependencies first).

local function dir_of()
  if _G.LUAREPL_HELPERS_DIR then return _G.LUAREPL_HELPERS_DIR end
  local info = debug and debug.getinfo and debug.getinfo(1, "S")
  local src = info and info.source or ""
  local p = src:match("^@(.*[/\\])")
  if p then return p end
  return "helpers/"
end

local dir = dir_of()
local order = { "framework", "sh", "fs", "json", "text", "web", "mcp", "state", "time", "path", "vcs", "proc", "crypto", "random", "math", "rlm_pack", "sys", "bench", "assertion" }
for _, name in ipairs(order) do
  local f = io.open(dir .. name .. ".lua", "r")
  assert(f, "helpers: cannot open " .. dir .. name .. ".lua")
  local src = f:read("a")
  f:close()
  local fn, err = (loadstring or load)(src, "@helpers/" .. name .. ".lua")
  assert(fn, "helpers: compile error in " .. name .. ".lua: " .. tostring(err))
  local ok, runerr = pcall(fn)
  assert(ok, "helpers: load error in " .. name .. ".lua: " .. tostring(runerr))
end

-- RF-47: register the loader and category packs as standard Lua modules so a
-- module lookup for 'helpers' / 'fs' / ... resolves to the SAME tables as the
-- injected globals (single instance — no duplicate state). package.loaded
-- entries provide the cached instance; package.preload entries cover fresh
-- interpreters where the cache may be empty.
local registered = { "helpers" }
for _, name in ipairs(order) do registered[#registered + 1] = name end
for _, name in ipairs(registered) do
  local mod = _G[name]
  if mod ~= nil then
    package.loaded[name] = mod
    package.preload[name] = function() return package.loaded[name] end
  end
end
