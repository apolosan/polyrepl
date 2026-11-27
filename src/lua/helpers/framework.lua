-- framework.lua — helpers registry, dispatcher and shared utilities (RF-33..RF-43)
-- Loaded FIRST by src/lua/helpers.lua. Pure Lua stdlib (5.1-5.5 compatible).
-- Contract: every helper returns (value, err); err is a string on failure.
-- Helpers NEVER throw across helpers.call / pack sugar (dispatcher pcall-wraps).

local helpers = {}
_G.helpers = helpers
helpers._registry = {}

local function safe_call(fn, args)
  local ok, v, e = pcall(fn, args)
  if ok then return v, e end
  return nil, tostring(v)
end

local function assign_pos(spec, pos)
  local out = {}
  local params = spec.params or {}
  -- Single table/array-typed param + multiple positional args: spread them as
  -- the parameter value, mirroring the JS dispatcher. Fixes `path.join("a","b")`
  -- (the canonical catalog signature) which previously assigned only the first
  -- string and failed the "must be table" validation.
  if #params == 1 and #pos > 1 and (params[1].type == "table" or params[1].type == "array") then
    out[params[1].name] = pos
    return out
  end
  local idx = 1
  local pnames = {}
  for _, pp in ipairs(params) do pnames[pp.name] = true end
  for i = 1, #pos do
    local p = pos[i]
    if p ~= nil and idx <= #params then
      if type(p) == "table" then
        -- FIRST table arg is positional (table-typed params: json value, path
        -- parts, state event); later tables are OPTIONS when their
        -- keys match declared param names, else positional.
        local first = true
        for j = 1, i - 1 do if pos[j] ~= nil then first = false break end end
        local keyy = false
        for k in pairs(p) do if pnames[k] then keyy = true break end end
        if first then
          out[params[idx].name] = p
          idx = idx + 1
        elseif keyy then
          for k, v in pairs(p) do out[k] = v end
        else
          out[params[idx].name] = p
          idx = idx + 1
        end
      else
        out[params[idx].name] = p
        idx = idx + 1
      end
    end
  end
  return out
end

local function validate(spec, args)
  for _, p in ipairs(spec.params or {}) do
    local v = args and args[p.name]
    if v == nil then
      if p.required then
        return nil, "missing required param '" .. p.name .. "' for " .. spec.name
      end
    elseif p.type and type(v) ~= p.type then
      return nil, "param '" .. p.name .. "' must be " .. p.type .. ", got " .. type(v)
    end
  end
  return true
end

function helpers.register(spec)
  assert(type(spec) == "table" and type(spec.name) == "string", "helper spec requires name")
  assert(type(spec.fn) == "function", "helper spec requires fn")
  assert(type(spec.pack) == "string", "helper spec requires pack")
  assert(not helpers._registry[spec.name], "helper already registered: " .. spec.name)
  helpers._registry[spec.name] = spec
  local pack = _G[spec.pack]
  if not pack then pack = {}; _G[spec.pack] = pack end
  local short = spec.name:match("^[^.]+%.(.+)$") or spec.name
  pack[short] = function(...)
    local args = assign_pos(spec, { ... })
    -- RF-HLP-CORE-09: a missing required param is reported, never turned into a runtime crash.
    for _, p in ipairs(spec.params or {}) do
      if p.required and (type(args) ~= "table" or args[p.name] == nil) then
        return nil, "missing required param '" .. p.name .. "' for " .. spec.name
      end
    end
    return safe_call(spec.fn, args)
  end
end

function helpers.call(name, args)
  local spec = helpers._registry[name]
  if not spec then return nil, "unknown helper '" .. name .. "'; run helpers.list()" end
  local ok, verr = validate(spec, args)
  if not ok then return nil, verr end
  return safe_call(spec.fn, args or {})
end

function helpers.list()
  local out = {}
  for name, spec in pairs(helpers._registry) do
    out[#out + 1] = { name = name, pack = spec.pack, summary = spec.summary or "", params = spec.params }
  end
  table.sort(out, function(a, b) return a.name < b.name end)
  return out
end

-- RF-66: compact one-shot catalog for the [HELPERS] envelope section.
-- Generated from the live registry — the tool never mirrors this in TS.
function helpers.catalog()
  local names = {}
  for name in pairs(helpers._registry) do names[#names + 1] = name end
  table.sort(names)
  local lines, lastPack = {}, nil
  for _, name in ipairs(names) do
    local spec = helpers._registry[name]
    if spec.pack ~= lastPack then
      lastPack = spec.pack
      lines[#lines + 1] = "[" .. spec.pack .. "]"
    end
    local summary = (spec.summary or ""):gsub("%s+", " "):gsub("^%s*(.-)%s*$", "%1")
    lines[#lines + 1] = "  " .. name .. " - " .. summary
  end
  return table.concat(lines, "\n")
end

function helpers.search(kw)
  kw = string.lower(kw or "")
  local out = {}
  for _, h in ipairs(helpers.list()) do
    if string.lower(h.name):find(kw, 1, true) or string.lower(h.summary):find(kw, 1, true) then
      out[#out + 1] = h
    end
  end
  return out
end

function helpers.help(name)
  local spec = helpers._registry[name]
  if not spec then return nil, "unknown helper '" .. name .. "'" end
  local lines = { "[" .. spec.name .. "] " .. (spec.summary or "") }
  for _, p in ipairs(spec.params or {}) do
    local req = p.required and " (required)" or " (optional)"
    lines[#lines + 1] = "  - " .. p.name .. ": " .. (p.type or "any") .. req .. (p.desc and (" -- " .. p.desc) or "")
  end
  return table.concat(lines, "\n")
end

function helpers.def(pack, name, summary, params, fn)
  helpers.register({ pack = pack, name = pack .. "." .. name, summary = summary, params = params, fn = fn })
end

-- shared utilities consumed by every category file via HELPERS_UTIL.*
_G.HELPERS_UTIL = {
  shell_quote = function(s)
    return "'" .. tostring(s):gsub("'", "'\\''") .. "'"
  end,
  split_lines = function(s)
    local lines = {}
    for line in (s .. "\n"):gmatch("(.-)\n") do lines[#lines + 1] = line end
    if #lines > 0 and lines[#lines] == "" then lines[#lines] = nil end
    return lines
  end,
  root_path = function()
    return _G.LUAREPL_PROJECT_ROOT or "."
  end,
  resolve_path = function(p)
    local s = tostring(p)
    if not s:match("^/") then s = HELPERS_UTIL.root_path() .. "/" .. s end
    return s:gsub("/+", "/")
  end,
  inside_root = function(p)
    local r = HELPERS_UTIL.root_path():gsub("/+$", "")
    local s = HELPERS_UTIL.resolve_path(p)
    return s == r or s:sub(1, #r + 1) == r .. "/"
  end,
}
