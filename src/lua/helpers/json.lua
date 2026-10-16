-- json helpers (RF-33..RF-43)
local U = HELPERS_UTIL
local helpers = _G.helpers
-- ---------------------------------------------------------------- json
local json = {}
_G.json = json
local json_null = {}
json.null = json_null

local function json_value(v, seen)
  local t = type(v)
  if t == "nil" then return "null"
  elseif t == "boolean" then return tostring(v)
  elseif t == "number" then
    if v ~= v or v == math.huge or v == -math.huge then return "null" end
    return string.format("%.14g", v)
  elseif t == "string" then
    return '"' .. v:gsub('[%z\1-\31"\\]', function(c)
      if c == '"' then return '\\"' elseif c == "\\" then return "\\\\"
      elseif c == "\n" then return "\\n" elseif c == "\r" then return "\\r"
      elseif c == "\t" then return "\\t"
      else return string.format("\\u%04x", c:byte()) end
    end) .. '"'
  elseif t == "table" then
    if v == json_null then return "null" end
    if seen[v] then return "null" end
    seen[v] = true
    local is_array = true
    local count = 0
    for k in pairs(v) do
      count = count + 1
      if type(k) ~= "number" or k < 1 or k % 1 ~= 0 or k > #v then is_array = false end
    end
    if is_array then
      for i = 1, #v do if v[i] == nil then is_array = false break end end
    end
    if is_array then
      local parts = {}
      for i = 1, #v do parts[i] = json_value(v[i], seen) end
      return "[" .. table.concat(parts, ",") .. "]"
    else
      local keys = {}
      for k in pairs(v) do keys[#keys + 1] = tostring(k) end
      table.sort(keys)
      local parts = {}
      for _, k in ipairs(keys) do
        local val = v[k]
        if type(val) ~= "function" and type(val) ~= "userdata" and type(val) ~= "thread" then
          parts[#parts + 1] = json_value(k, seen) .. ":" .. json_value(val, seen)
        end
      end
      return "{" .. table.concat(parts, ",") .. "}"
    end
  end
  return "null"
end

function json.encode(v)
  local ok, res = pcall(json_value, v, {})
  if not ok then return nil, "json encode failed: " .. tostring(res) end
  return res
end

local json_encode_impl = json.encode

local function utf8_char(code)
  if code < 0x80 then return string.char(code)
  elseif code < 0x800 then return string.char(0xC0 + math.floor(code / 0x40), 0x80 + code % 0x40)
  elseif code < 0x10000 then
    return string.char(0xE0 + math.floor(code / 0x1000),
      0x80 + math.floor(code % 0x1000 / 0x40), 0x80 + code % 0x40)
  else
    return string.char(0xF0 + math.floor(code / 0x40000),
      0x80 + math.floor(code % 0x40000 / 0x1000),
      0x80 + math.floor(code % 0x1000 / 0x40), 0x80 + code % 0x40)
  end
end

function json.decode(s)
  if type(s) ~= "string" then return nil, "json.decode expects a string" end
  local pos = 1
  local ok_all, err_all
  local function fail(msg)
    err_all = msg .. " at position " .. pos
    error(msg, 0)
  end
  local function skip()
    while pos <= #s and s:sub(pos, pos):match("%s") do pos = pos + 1 end
  end
  local function parse_string()
    pos = pos + 1
    local out = {}
    while true do
      local c = s:sub(pos, pos)
      if c == "" then fail("unterminated string") end
      if c == '"' then pos = pos + 1 return table.concat(out) end
      if c == "\\" then
        local e = s:sub(pos + 1, pos + 1)
        if e == "n" then out[#out + 1] = "\n"; pos = pos + 2
        elseif e == "t" then out[#out + 1] = "\t"; pos = pos + 2
        elseif e == "r" then out[#out + 1] = "\r"; pos = pos + 2
        elseif e == "b" then out[#out + 1] = "\b"; pos = pos + 2
        elseif e == "f" then out[#out + 1] = "\f"; pos = pos + 2
        elseif e == "/" or e == '"' or e == "\\" then out[#out + 1] = e; pos = pos + 2
        elseif e == "u" then
          local hex = s:sub(pos + 2, pos + 5)
          if not hex:match("^%x%x%x%x$") then fail("bad \\u escape") end
          out[#out + 1] = utf8_char(tonumber(hex, 16))
          pos = pos + 6
        else fail("bad escape \\" .. tostring(e)) end
      else
        out[#out + 1] = c
        pos = pos + 1
      end
    end
  end
  local parse_value
  parse_value = function()
    skip()
    local c = s:sub(pos, pos)
    if c == "{" then
      pos = pos + 1
      local obj = {}
      skip()
      if s:sub(pos, pos) == "}" then pos = pos + 1 return obj end
      while true do
        skip()
        if s:sub(pos, pos) ~= '"' then fail("expected string key") end
        local k = parse_string()
        skip()
        if s:sub(pos, pos) ~= ":" then fail("expected ':'") end
        pos = pos + 1
        local v = parse_value()
        obj[k] = v
        skip()
        local c2 = s:sub(pos, pos)
        if c2 == "," then pos = pos + 1
        elseif c2 == "}" then pos = pos + 1 return obj
        else fail("expected ',' or '}'") end
      end
    elseif c == "[" then
      pos = pos + 1
      local arr = {}
      skip()
      if s:sub(pos, pos) == "]" then pos = pos + 1 return arr end
      local i = 0
      while true do
        i = i + 1
        arr[i] = parse_value()
        skip()
        local c2 = s:sub(pos, pos)
        if c2 == "," then pos = pos + 1
        elseif c2 == "]" then pos = pos + 1 return arr
        else fail("expected ',' or ']'") end
      end
    elseif c == '"' then
      return parse_string()
    elseif c == "t" then
      if s:sub(pos, pos + 3) == "true" then pos = pos + 4 return true end
      fail("invalid literal")
    elseif c == "f" then
      if s:sub(pos, pos + 4) == "false" then pos = pos + 5 return false end
      fail("invalid literal")
    elseif c == "n" then
      if s:sub(pos, pos + 3) == "null" then pos = pos + 4 return json_null end
      fail("invalid literal")
    else
      local num = s:match("^-?%d+%.?%d*[eE]?[+-]?%d*", pos)
      if not num or num == "" then fail("unexpected character") end
      pos = pos + #num
      return tonumber(num)
    end
  end
  ok_all, err_all = pcall(parse_value)
  if not ok_all then return nil, "invalid JSON: " .. tostring(err_all) end
  skip()
  if pos <= #s then return nil, "invalid JSON: trailing content at " .. pos end
  return err_all
end

local json_decode_impl = json.decode

helpers.def("json", "encode", "Encode a Lua value to JSON: (json_string, err).", {
  { name = "value", desc = "any serializable value" },
}, function(a) return json_encode_impl(a.value) end)

helpers.def("json", "decode", "Decode a JSON string to Lua values: (value, err). null -> json.null.", {
  { name = "text", type = "string", required = true },
}, function(a) return json_decode_impl(a.text) end)

helpers.def("json", "pretty", "Pretty-print a JSON string with 2-space indentation.", {
  { name = "text", type = "string", required = true },
}, function(a)
  local v, err = json_decode_impl(a.text)
  if err then return nil, err end
  -- Array detection: a table is an array iff every pair is consumed by the
  -- 1..n sequence. The old loop iterated `1..#v` and could never see a nil
  -- slot, so EVERY object was classified as an array and pretty-printed "[]".
  local function is_array(v)
    local i = 1
    for _ in pairs(v) do
      if v[i] == nil then return false end
      i = i + 1
    end
    return true
  end
  local function pp(v, ind)
    local t = type(v)
    if t ~= "table" then return json_value(v, {}) end
    if is_array(v) then
      if #v == 0 then return "[]" end
      local parts = {}
      for i = 1, #v do parts[i] = pp(v[i], ind + 1) end
      return "[\n" .. string.rep("  ", ind + 1) .. table.concat(parts, ",\n" .. string.rep("  ", ind + 1)) .. "\n" .. string.rep("  ", ind) .. "]"
    end
    local keys = {}
    for k in pairs(v) do keys[#keys + 1] = tostring(k) end
    table.sort(keys)
    if #keys == 0 then return "{}" end
    local parts = {}
    for _, k in ipairs(keys) do
      parts[#parts + 1] = json_value(k, {}) .. ": " .. pp(v[k], ind + 1)
    end
    return "{\n" .. string.rep("  ", ind + 1) .. table.concat(parts, ",\n" .. string.rep("  ", ind + 1)) .. "\n" .. string.rep("  ", ind) .. "}"
  end
  return pp(v, 0)
end)


-- impl aliases shared with mcp/state/web
_G.HELPERS_IMPL = { json_encode = json_encode_impl, json_decode = json_decode_impl }
