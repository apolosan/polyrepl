-- <category> helpers (RF-33..RF-43) — loaded by src/lua/helpers.lua
local U = HELPERS_UTIL
local helpers = _G.helpers
-- ---------------------------------------------------------------- state
helpers.def("state", "keys", "Sorted top-level keys of AGENT_STATE.", {}, function()
  local keys = {}
  for k in pairs(_G.AGENT_STATE or {}) do keys[#keys + 1] = tostring(k) end
  table.sort(keys)
  return keys
end)

helpers.def("state", "get", "Read a nested value from AGENT_STATE by dotted path.", {
  { name = "path", type = "string", required = true, desc = "e.g. 'session.cfg.depth'" },
}, function(a)
  local cur = _G.AGENT_STATE
  for part in a.path:gmatch("[^%.]+") do
    if type(cur) ~= "table" then return nil, "key not found: " .. a.path end
    cur = cur[part]
  end
  if cur == nil then return nil, "key not found: " .. a.path end
  return cur
end)

helpers.def("state", "set", "Write a nested value into AGENT_STATE by dotted path. Returns true.", {
  { name = "path", type = "string", required = true },
  { name = "value", desc = "any serializable value" },
}, function(a)
  local cur = _G.AGENT_STATE
  local parts = {}
  for part in a.path:gmatch("[^%.]+") do parts[#parts + 1] = part end
  for i = 1, #parts - 1 do
    local p = parts[i]
    if type(cur[p]) ~= "table" then cur[p] = {} end
    cur = cur[p]
  end
  cur[parts[#parts]] = a.value
  return true
end)

helpers.def("state", "log_append", "Append a JSON event line to .agent/events.log (adds ts).", {
  { name = "event", type = "table", required = true },
}, function(a)
  local e = {}
  for k, v in pairs(a.event) do e[k] = v end
  e.ts = os.date("!%Y-%m-%dT%H:%M:%SZ")
  local line, err = HELPERS_IMPL.json_encode(e)
  if err then return nil, err end
  local dir = U.root_path() .. "/.agent"
  local _, code = _G.sh.run("mkdir -p " .. U.shell_quote(dir))
  if code ~= 0 then return nil, "cannot create " .. dir end
  local f = io.open(dir .. "/events.log", "ab")
  if not f then return nil, "cannot open events.log" end
  f:write(line, "\n")
  f:close()
  return true
end)

helpers.def("state", "log_tail", "Read the last N events from .agent/events.log as decoded tables.", {
  { name = "n", type = "number", required = true },
}, function(a)
  local f = io.open(U.root_path() .. "/.agent/events.log", "rb")
  if not f then return {} end
  local content = f:read("a")
  f:close()
  local lines = U.split_lines(content)
  if #lines > a.n then
    local keep = {}
    for i = #lines - a.n + 1, #lines do keep[#keep + 1] = lines[i] end
    lines = keep
  end
  local out = {}
  for _, line in ipairs(lines) do
    if line ~= "" then
      local v, err = HELPERS_IMPL.json_decode(line)
      if not err then out[#out + 1] = v end
    end
  end
  return out
end)


-- RF-63: memofy / lru / dump_diff / gc_pre_dump / event_stream_day
helpers.def("state", "memofy", "Return a cached wrapper of fn keyed by key (per-session cache).", {
  { name = "key", type = "string", required = true },
  { name = "fn", type = "function", required = true },
}, function(a)
  _G.__LUAREPL_MEMO = _G.__LUAREPL_MEMO or {}
  local cache = _G.__LUAREPL_MEMO
  return function(...)
    if cache[a.key] ~= nil then return cache[a.key] end
    local v = a.fn(...)
    cache[a.key] = v
    return v
  end
end)

helpers.def("state", "lru", "Fixed-capacity LRU cache; returns { get(k), set(k, v) }.", {
  { name = "cap", type = "number", required = true },
}, function(a)
  local cap = math.max(1, math.floor(a.cap or 10))
  _G.__LUAREPL_LRU = _G.__LUAREPL_LRU or {}
  local store = _G.__LUAREPL_LRU
  local order = {}
  local function touch(k)
    for i, kk in ipairs(order) do if kk == k then table.remove(order, i) break end end
    order[#order + 1] = k
  end
  return {
    get = function(_, k)
      local v = store[k]
      if v ~= nil then touch(k) end
      return v
    end,
    set = function(_, k, v)
      if store[k] == nil and next(store) ~= nil then
        while #order >= cap do
          local evicted = table.remove(order, 1)
          store[evicted] = nil
        end
      end
      store[k] = v
      touch(k)
    end,
  }
end)

helpers.def("state", "dump_diff", "List leaf changes between two tables: {key, old, new} entries.", {
  { name = "left", type = "table", required = true },
  { name = "right", type = "table", required = true },
}, function(x)
  local out = {}
  local function walk(pa, pb, prefix)
    for k, v in pairs(pb) do
      local key = prefix == "" and tostring(k) or prefix .. "." .. tostring(k)
      if type(v) == "table" and type(pa[k]) == "table" then
        walk(pa[k], v, key)
      elseif pa[k] ~= v then
        out[#out + 1] = { key = key, old = pa[k], new = v }
      end
    end
  end
  walk(x.left, x.right, "")
  return out
end)

helpers.def("state", "gc_pre_dump", "Remove non-serializable values (functions, userdata, threads) from AGENT_STATE before dumping.", {}, function()
  local function clean(t)
    for k, v in pairs(t) do
      local tv = type(v)
      if tv == "function" or tv == "userdata" or tv == "thread" then t[k] = nil
      elseif tv == "table" then clean(v) end
    end
  end
  clean(AGENT_STATE)
  return true
end)

helpers.def("state", "event_stream_day", "Count events.log entries for today (YYYY-MM-DD prefix).", {}, function()
  local root = HELPERS_UTIL.root_path() or "."
  local f = io.open(root .. "/.agent/events.log", "r")
  if not f then return 0 end
  local today = os.date("%Y-%m-%d")
  local n = 0
  for line in f:lines() do
    if line:sub(1, #today) == today then n = n + 1 end
  end
  f:close()
  return n
end)
